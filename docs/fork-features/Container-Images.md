# Container images

Every push to `master` that passes the `ci` job (all test jobs and Docker builds)
publishes the `debian-trixie` image (`linux/amd64`) to the GitHub Container
Registry:

| Tag | Meaning |
|---|---|
| `ghcr.io/gitchalwoo/pigallery2.5:sha-<commit>` | The image of one `master` commit. Never moved. |
| `ghcr.io/gitchalwoo/pigallery2.5:master` | The latest published `master` commit. |

The `publish-ghcr` job in `.github/workflows/build.yml` builds from the same
release artifact and reuses the build cache of the verification job, so the
pushed image matches the one that was verified. It authenticates with the
workflow's `GITHUB_TOKEN`; no registry secret is needed. Forks of this
repository skip the job.

Each image carries the labels `org.opencontainers.image.revision` (the commit)
and `org.opencontainers.image.source`. The workflow summary lists the digest.
Pin deployments by digest (`ghcr.io/gitchalwoo/pigallery2.5@sha256:…`), not by
the moving `master` tag.

Pull requests and branches other than `master` publish nothing. The inherited
`push-docker` job (Docker Hub, `*.*` tags) is unchanged.

To run a published image:

```bash
docker pull ghcr.io/gitchalwoo/pigallery2.5:master
docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' \
  ghcr.io/gitchalwoo/pigallery2.5:master
```

The `docker/docker-compose` examples work with this image in place of
`bpatrik/pigallery2`.
