"""Read Tower regression fixtures directly from the checked-in workbook."""

from datetime import datetime, timedelta
import json
import argparse
import re
from pathlib import Path, PurePosixPath
from zipfile import ZipFile
import xml.etree.ElementTree as ET


def read_tower_rows(tower_id):
    workbook = Path(__file__).resolve().parents[1] / "Document" / "Tower inclination monitoring system.xlsx"
    with ZipFile(workbook) as package:
        strings = [
            "".join(node.text or "" for node in item.findall(".//{*}t"))
            for item in ET.fromstring(package.read("xl/sharedStrings.xml"))
        ]
        tabs = ET.fromstring(package.read("xl/workbook.xml")).findall(".//{*}sheet")
        tab = next(tab for tab in tabs if tab.get("name") == tower_id)
        relationship_id = next(value for key, value in tab.attrib.items() if key.endswith("}id"))
        relationships = ET.fromstring(package.read("xl/_rels/workbook.xml.rels"))
        target = next(rel.get("Target") for rel in relationships if rel.get("Id") == relationship_id)
        sheet_path = target.lstrip("/") if target.startswith("/") else str(PurePosixPath("xl") / target)
        rows = ET.fromstring(package.read(sheet_path)).findall(".//{*}row")

    epoch = datetime(1899, 12, 30)
    fields = ("Date", "Time", "X", "Y", "Z", "Battery")
    for row in rows[1:]:
        cells = {}
        for cell in row:
            value = cell.findtext("{*}v")
            if value is not None:
                column = cell.get("r").rstrip("0123456789")
                cells[column] = strings[int(value)] if cell.get("t") == "s" else value
        if not all(column in cells for column in "ABCDEF"):
            continue
        date, time, *numbers = [cells[column] for column in "ABCDEF"]
        if "-" not in date:
            date = (epoch + timedelta(days=float(date))).date().isoformat()
        if ":" not in time:
            time = (epoch + timedelta(seconds=round(float(time) * 86400))).time().isoformat()
        yield dict(zip(fields, [date, time, *map(float, numbers)]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--all-towers", action="store_true")
    settings = parser.parse_args()
    if settings.all_towers:
        workbook = Path(__file__).resolve().parents[1] / "Document" / "Tower inclination monitoring system.xlsx"
        with ZipFile(workbook) as package:
            names = [tab.get("name") for tab in ET.fromstring(package.read("xl/workbook.xml")).findall(".//{*}sheet")]
        print(json.dumps({name: list(read_tower_rows(name)) for name in names if re.fullmatch(r"TWR-[0-9]+", name)}))
    else:
        print(json.dumps(list(read_tower_rows("TWR-01"))))
