"""Public triggers and severity: CISA KEV, FIRST EPSS, NVD, ransomware.live. All free, no key."""
import requests

KEV_URLS = ["https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
            "https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json"]
_kev = None


def kev_for_vendor(term: str) -> list:
    global _kev
    try:
        if _kev is None:
            for u in KEV_URLS:
                try:
                    _kev = requests.get(u, timeout=20).json().get("vulnerabilities", [])
                    break
                except Exception:
                    continue
            if _kev is None:
                raise RuntimeError("no KEV source reachable")
        t = term.lower()
        hits = [v for v in _kev if t in (v.get("vendorProject", "") + " " + v.get("product", "")).lower()]
        hits.sort(key=lambda v: v.get("dateAdded", ""), reverse=True)
        return [{"cve": v["cveID"], "product": v.get("product"), "added": v.get("dateAdded"),
                 "ransomware": v.get("knownRansomwareCampaignUse"), "name": v.get("vulnerabilityName")} for v in hits[:10]]
    except Exception as e:
        return [{"error": f"KEV unavailable: {type(e).__name__}"}]


def epss(cve: str):
    try:
        d = requests.get("https://api.first.org/data/v1/epss", params={"cve": cve}, timeout=15).json().get("data", [])
        return {"epss": float(d[0]["epss"]), "percentile": float(d[0]["percentile"])} if d else None
    except Exception:
        return None


def nvd(cve: str):
    try:
        j = requests.get("https://services.nvd.nist.gov/rest/json/cves/2.0", params={"cveId": cve}, timeout=20).json()
        v = j["vulnerabilities"][0]["cve"]
        m = v.get("metrics", {})
        for k in ("cvssMetricV31", "cvssMetricV40", "cvssMetricV30"):
            if m.get(k):
                d = m[k][0]["cvssData"]
                return {"cvss": d.get("baseScore"), "severity": d.get("baseSeverity"),
                        "summary": v["descriptions"][0]["value"][:300]}
        return {"cvss": None, "summary": v["descriptions"][0]["value"][:300]}
    except Exception:
        return None


def vuln(cve: str) -> dict:
    return {"cve": cve, "nvd": nvd(cve), "epss": epss(cve)}


def ransomware_recent(term: str) -> list:
    """Companies named on ransomware leak sites (ransomware.live free API)."""
    try:
        j = requests.get(f"https://api.ransomware.live/v2/searchvictims/{term}", timeout=15).json()
        return [{"victim": x.get("victim") or x.get("post_title"), "group": x.get("group") or x.get("group_name"),
                 "date": x.get("discovered") or x.get("published")} for x in (j if isinstance(j, list) else [])][:10]
    except Exception as e:
        return [{"error": f"ransomware.live unavailable: {type(e).__name__}"}]
