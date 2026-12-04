import sqlite3

from fastapi.testclient import TestClient

from app.main import create_app


def test_project_lifecycle(client):
    created = client.post(
        "/api/v1/projects", json={"name": "  Poster  ", "description": "  First  "}
    )
    assert created.status_code == 201
    project = created.json()
    assert len(project["id"]) == 32
    assert project["name"] == "Poster"
    assert project["description"] == "First"
    assert project["schema_version"] == 1
    assert project["created_at"] == project["updated_at"]

    assert client.get(f"/api/v1/projects/{project['id']}").json() == project
    assert [p["id"] for p in client.get("/api/v1/projects").json()] == [project["id"]]

    renamed = client.patch(f"/api/v1/projects/{project['id']}", json={"name": "Banner"}).json()
    assert renamed["name"] == "Banner"
    assert renamed["description"] == "First"  # untouched when omitted
    assert renamed["updated_at"] >= project["updated_at"]

    cleared = client.patch(f"/api/v1/projects/{project['id']}", json={"description": None}).json()
    assert cleared["description"] is None

    assert client.delete(f"/api/v1/projects/{project['id']}").status_code == 204
    assert client.get(f"/api/v1/projects/{project['id']}").status_code == 404
    assert client.get("/api/v1/projects").json() == []


def test_projects_survive_restart(settings):
    with TestClient(create_app(settings)) as first:
        project_id = first.post("/api/v1/projects", json={"name": "Persisted"}).json()["id"]
    with TestClient(create_app(settings)) as second:
        assert second.get(f"/api/v1/projects/{project_id}").json()["name"] == "Persisted"


def test_validation_errors_use_the_error_format(client):
    for payload in ({}, {"name": "   "}, {"name": "x" * 121}, {"name": "ok", "extra": 1}):
        response = client.post("/api/v1/projects", json=payload)
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "invalid_input"

    project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    response = client.patch(f"/api/v1/projects/{project_id}", json={"name": None})
    assert response.status_code == 422


def test_unknown_project_is_404(client):
    for response in (
        client.get("/api/v1/projects/unknown"),
        client.patch("/api/v1/projects/unknown", json={"name": "x"}),
        client.delete("/api/v1/projects/unknown"),
        client.get("/api/v1/projects/unknown/assets"),
    ):
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "project_not_found"


def test_database_schema_is_versioned_with_foreign_keys(settings, client):
    connection = sqlite3.connect(settings.database_path)
    assert connection.execute("PRAGMA user_version").fetchone()[0] == 3
    assert connection.execute("PRAGMA foreign_key_list(assets)").fetchall()
    connection.close()
