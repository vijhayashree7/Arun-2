#!/usr/bin/env python3
"""Create a Tank RLA test report with full data (all sections) and generate its PDF."""
import json, os, sys, urllib.request

BASE = "http://localhost:3000"
ADMIN = "cmvoyxxdn0000sx4ao65tzrsp"

def req(method, path, body=None, token=ADMIN):
    url = BASE + path
    data = None
    headers = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    r = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(r, timeout=120) as resp:
            raw = resp.read()
            ct = resp.headers.get("Content-Type", "")
            if "json" in ct:
                return json.loads(raw)
            return raw
    except urllib.error.HTTPError as e:
        return {"error": e.code, "body": e.read().decode(errors="replace")[:300]}

# 1. find a real client
clients = req("GET", "/api/clients")
client_id = clients["items"][0]["id"]
print("client:", client_id)

fs = {
    "reportDate": "2026-12-17",
    "frontCaption1": "Storage Tank TK-201",
    "frontCaption2": "Fixed Cone Roof Storage Tank - 5000 m3",
    "mainImagePath": None,
    "signPrepared": {"name": "Rahul Sharma", "designation": "NDT Inspector", "date": "2026-12-17", "signaturePath": None},
    "signReviewed": {"name": "Anil Verma", "designation": "QC Manager", "date": "2026-12-17", "signaturePath": None},
    "signApproved": {"name": "S. Nair", "designation": "Plant Head", "date": "2026-12-17", "signaturePath": None},
    "techRows": [
        {"id": "t1", "label": "Tank Diameter", "value": "18.0 m"},
        {"id": "t2", "label": "Tank Height", "value": "14.5 m"},
        {"id": "t3", "label": "Capacity", "value": "5000 m3"},
        {"id": "t4", "label": "Design Pressure", "value": "0.5 kg/cm2"},
        {"id": "t5", "label": "Material of Construction", "value": "IS 2062 Gr B"},
    ],
    "nozzleRows": [
        {"id": "n1", "nozzleNo": "N1", "description": "Inlet nozzle", "size": '6"', "schedule": "Sch 40"},
        {"id": "n2", "nozzleNo": "N2", "description": "Outlet nozzle", "size": '8"', "schedule": "Sch 40"},
        {"id": "n3", "nozzleNo": "N3", "description": "Vent nozzle", "size": '2"', "schedule": "Sch 80"},
    ],
    "shellDrawings": [],
    "utShells": [
        {"id": "u1", "label": "Shell-1", "assetNo": "TK-201-S1", "moc": "IS 2062 Gr B", "nominalThickness": "8.0",
         "rows": [
            {"id": "r1", "rowLabel": "Course 1", "readings": ["7.8","7.9","7.7","8.0","7.8","7.9","7.8","7.9"], "minT": "7.7", "wallLossPct": "3.8"},
            {"id": "r2", "rowLabel": "Course 2", "readings": ["7.9","7.8","7.9","8.0","7.9","7.8","7.9","7.9"], "minT": "7.8", "wallLossPct": "2.5"},
         ]},
        {"id": "u2", "label": "Shell-2", "assetNo": "TK-201-S2", "moc": "IS 2062 Gr B", "nominalThickness": "10.0",
         "rows": [
            {"id": "r3", "rowLabel": "Course 1", "readings": ["9.8","9.9","9.7","10.0","9.8","9.9","9.8","9.9"], "minT": "9.7", "wallLossPct": "3.0"},
         ]},
    ],
    "observationText": "The tank shell was inspected by ultrasonic thickness measurement at eight scanning locations per course. General corrosion was observed on the lower courses; measured thicknesses remain above the minimum required. No significant pitting or laminations were noted.",
    "conclusionRows": [
        {"id": "c1", "label": "Shell corrosion", "value": "Acceptable - remaining thickness above t-min; recoat external surface at next shutdown."},
        {"id": "c2", "label": "Nozzles", "value": "No measurable wall loss; gasket faces in good condition."},
        {"id": "c3", "label": "Next inspection", "value": "Recommended at the next 5-year shutdown."},
    ],
    "photos": [],
}

body = {
    "reportNumber": "TRLA/2030",
    "clientId": client_id,
    "plantId": None,
    "location": "Valsad, Gujarat",
    "inspectionDate": "2026-12-17",
    "inspectorName": "Rahul Sharma",
    "formState": fs,  # OBJECT, not a string — matches how the editor saves
}
created = req("POST", "/api/tank-rla", body)
if "id" not in created:
    print("CREATE FAILED:", created); sys.exit(1)
new_id = created["id"]
print("created report id:", new_id)
with open("/tmp/tank-test-id.txt", "w") as f:
    f.write(new_id)

# 2. verify the saved formState has the data (normalizer preserved it)
got = req("GET", f"/api/tank-rla/{new_id}")
gfs = json.loads(got.get("formState", "{}") or "{}")
print("saved techRows:", len(gfs.get("techRows", [])),
      "nozzleRows:", len(gfs.get("nozzleRows", [])),
      "utShells:", len(gfs.get("utShells", [])),
      "conclusionRows:", len(gfs.get("conclusionRows", [])))

# 3. generate PDF
pdf = req("GET", f"/api/tank-rla/{new_id}/pdf")
with open("/tmp/tank-test.pdf", "wb") as f:
    f.write(pdf)
print("pdf bytes:", len(pdf), "header_ok:", pdf[:5] == b"%PDF-")
