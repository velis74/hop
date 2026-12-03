"""WSGI entry point of the Django application."""

import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "hop.settings")

application = get_wsgi_application()
