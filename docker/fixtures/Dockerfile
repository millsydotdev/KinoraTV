# Kinora Synthetic Media, EPG & Xtream Codes Fixture Server
# Lightweight, secure, non-root Alpine container for local and CI testing.
FROM python:3.15-alpine3.24

ARG APP_VERSION=development

LABEL maintainer="millsydotdev" \
      description="Kinora local mock IPTV, EPG and stream fixture server" \
      version="${APP_VERSION}"

ENV FIXTURE_VERSION=${APP_VERSION}

# Install current security updates and remove pip, which the stdlib-only fixture never uses.
RUN --mount=type=secret,id=runner-ca,target=/etc/ssl/certs/ca-certificates.crt,required=true \
    apk upgrade --no-cache \
    && rm -rf /usr/local/lib/python3.15/site-packages/pip /usr/local/lib/python3.15/site-packages/pip-*.dist-info /usr/local/lib/python3.15/ensurepip /usr/local/bin/pip* \
    && addgroup -S kinora \
    && adduser -S kinora -G kinora

WORKDIR /app

COPY server.py /app/server.py
RUN chmod +x /app/server.py && chown -R kinora:kinora /app

USER kinora

EXPOSE 18765

ENV PYTHONUNBUFFERED=1 \
    FIXTURE_HOST=0.0.0.0 \
    FIXTURE_PORT=18765

HEALTHCHECK --interval=10s --timeout=3s --start-period=2s --retries=3 \
  CMD python3 -c "import urllib.request; urllib.request.urlopen('http://localhost:18765/health')" || exit 1

ENTRYPOINT ["python3", "/app/server.py"]
