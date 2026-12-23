import json
import re

import pytest

from fastapi.testclient import TestClient

from hop.api.main import app
from hop.api.openapi_docs import ERROR_CODES

URL = re.compile(r"https?://[^\s)\"]+")
INFRASTRUCTURE = re.compile(r"motis|gtfs|derp|transitous|transitclock|allauth|headless|django", re.IGNORECASE)
# The error body schemas of fastapi-viewsets describe the library's own error vocabulary.
LIBRARY_SCHEMAS = {"ApiErrorBody", "ApiFieldError"}


@pytest.fixture(scope="module")
def schema() -> dict:
    return TestClient(app).get("/api/openapi.json").json()


def operations(schema: dict):
    for path, methods in schema["paths"].items():
        for method, operation in methods.items():
            yield path, method, operation


def test_every_operation_is_under_api_v1(schema):
    assert {path.split("/")[1:3] == ["api", "v1"] for path in schema["paths"]} == {True}


def test_every_operation_links_to_its_swagger_ui_entry(schema):
    for path, method, operation in operations(schema):
        tag = re.sub(r"[^\w-]", "_", operation["tags"][0])
        link = f'<a href="/api/docs#/{tag}/{operation["operationId"]}"'
        assert link in operation["description"], f"{method} {path}"


def test_every_operation_declares_its_session(schema):
    schemes = set(schema["components"]["securitySchemes"])
    for path, method, operation in operations(schema):
        assert "security" in operation, f"{method} {path}"
        assert {name for entry in operation["security"] for name in entry} <= schemes


def test_the_account_operations_take_the_client_type(schema):
    for path, method, operation in operations(schema):
        if path.startswith("/api/v1/account/") and not path.endswith(("/schema", "/me")):
            assert {"$ref": "#/components/parameters/ClientType"} in operation["parameters"], f"{method} {path}"


def test_descriptions_do_not_name_the_infrastructure(schema):
    public = {**schema, "components": {**schema["components"]}}
    public["components"]["schemas"] = {
        name: value for name, value in schema["components"]["schemas"].items() if name not in LIBRARY_SCHEMAS
    }

    text = URL.sub("", json.dumps(public)).replace("DERP, o.brezavta.si", "").replace("DERP terms of use", "")

    assert INFRASTRUCTURE.findall(text) == []


def test_the_description_lists_each_attribution_on_its_own_line(schema):
    lines = schema["info"]["description"].splitlines()

    share_alike = [line for line in lines if line.startswith("- Timetable and real-time data under [CC BY-SA 4.0]")]
    assert len(share_alike) == 1
    assert "[DUJPP, nap.si](https://nap.si); SŽ – Potniški promet" in share_alike[0]
    assert any(line.startswith("- Timetable data under [ODbL 1.0]") for line in lines)
    assert "[DERP, o.brezavta.si](https://o.brezavta.si)" in share_alike[0]
    assert (
        "- Real-time data under [DERP terms of use](https://o.brezavta.si): [DERP, o.brezavta.si](https://o.brezavta.si)"
        in lines
    )
    assert any(line.startswith("- Streets and walking routes: © OpenStreetMap contributors") for line in lines)


def test_the_description_states_the_licence_obligations_of_whoever_uses_the_data(schema):
    description = schema["info"]["description"]

    assert "changed from the original data" in description
    assert "without a warranty of any kind" in description
    assert "must meet the terms of each source's licence" in description
    assert "credit the source, link the licence, keep the notice about liability" in description
    assert (
        "[Datenlizenz Mobilitätsverbünde Österreich]"
        "(https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en)" in description
    )


def test_redoc_styles_the_try_buttons():
    page = TestClient(app).get("/api/redoc")

    assert page.status_code == 200
    assert ".api-try-button a" in page.text
    assert "/api/openapi.json" in page.text


def test_swagger_ui_opens_try_it_out_and_hides_redoc_content():
    page = TestClient(app).get("/api/docs")

    assert page.status_code == 200
    assert '"tryItOutEnabled": true' in page.text
    assert ".redoc-only" in page.text
    assert "requestInterceptor: addCsrfToken," in page.text


def test_every_error_code_of_the_operations_is_in_the_error_table(schema):
    operations = json.dumps(schema["paths"])
    codes = set(re.findall(r"hop\.[a-z_]+", operations))

    assert codes - set(ERROR_CODES) == set()
    assert "| `hop.stop_not_found` | 404 |" in schema["info"]["description"]
