# PiGallery2 docker installation

You can use [docker](https://docs.docker.com/install/) to run PiGallery2. 

For docker installation and usage, please see the [documentation](https://bpatrik.github.io/pigallery2/setup/docker/).

## MySQL / MariaDB

The [with-mysql Compose example](docker-compose/with-mysql/docker-compose.yml)
selects MySQL through `Database-*` environment variables and starts PiGallery2
once MariaDB's health check passes. At startup PiGallery2 also retries a
database server that is not reachable yet for about a minute.

Older versions of this example never used MariaDB: their `command:` was not
applied, so the gallery ran on SQLite inside the `db-data` volume. Switching to
the current example starts an empty MariaDB gallery, which indexes the photos
again; users and sharing links of the old SQLite database are not carried over.

## Experimental ARMv7 build

Published fork images remain amd64/arm64-only. An isolated ARM32 experiment
using Debian's Node 24 packages passed application and media smoke checks,
including a Canon CR2 thumbnail (not repeated on Node 26). See the [test report and reproduction steps](../docs/fork-features/ARMv7-Docker-Experiment.md).

The [experimental Dockerfile](armv7/Dockerfile.experimental) expects `release/`
as its build context, not the repository root. It is not a production image.

