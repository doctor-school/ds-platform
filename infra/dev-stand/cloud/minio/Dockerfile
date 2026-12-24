# MinIO for the cloud recipe (#5044). `minio/minio` can no longer be pulled
# anonymously (its community edition ships as source only), so a machine without a
# cached copy builds it, from the same pinned source as ci.yml `api-e2e`.
FROM golang:1.24.8-alpine AS build
ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOFLAGS=-p=4
# The `ca` secret is the machine's own trust store: a cloud VM re-terminates TLS
# with a certificate authority that the base image does not know.
RUN --mount=type=secret,id=ca,required=true SSL_CERT_FILE=/run/secrets/ca \
    go install github.com/minio/minio@v0.0.0-20260212201848-7aac2a2c5b7c

FROM alpine:3.22
COPY --from=build /go/bin/minio /usr/bin/minio
EXPOSE 9000 9001
ENTRYPOINT ["minio"]
