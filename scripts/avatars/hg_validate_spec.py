"""Validate a human-spec JSON file against the schema. Used by the AVARA dev endpoint.

python3 scripts/avatars/hg_validate_spec.py <schema.json> <spec.json>  -> prints a JSON list of errors, exit 1 if any.
"""
import json
import sys

import jsonschema

schema = json.load(open(sys.argv[1], encoding="utf-8"))
spec = json.load(open(sys.argv[2], encoding="utf-8"))
errors = [
    ("/".join(str(part) for part in error.path) or "spec") + ": " + error.message[:200]
    for error in jsonschema.Draft202012Validator(schema).iter_errors(spec)
]
print(json.dumps(errors))
sys.exit(1 if errors else 0)
