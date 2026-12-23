import os
from backend.app import create_app

app = create_app()

if __name__ == "__main__":
    # Local development only. Production deployment must use a WSGI server.
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "5000"))
    debug = os.getenv("FLASK_DEBUG", "false").strip().lower() in {
        "1", "true", "yes", "on"
    }
    app.run(host=host, port=port, debug=debug)
