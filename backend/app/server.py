from fastapi import FastAPI

app = FastAPI(title="Amp")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
