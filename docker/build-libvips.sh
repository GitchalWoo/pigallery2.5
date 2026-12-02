#!/bin/sh
set -eu

# Sharp 0.35.6 requires a newer libvips than the base distributions provide.
# Keep the system codec libraries, including libheif for HEIC and libjxl for JPEG XL decoding.
# The decoders are required (enabled), so a missing library fails the build instead of
# silently dropping the format at startup.
libvips_version=8.18.8
libvips_sha256=7871fc98498d90879d866b7de46cb52209dc859de7662dd6f596e7b0ff95014b
libvips_build_dir=$(mktemp -d)
trap 'rm -rf "$libvips_build_dir"' EXIT HUP INT TERM

curl -fsSL --retry 3 \
  "https://github.com/libvips/libvips/releases/download/v${libvips_version}/vips-${libvips_version}.tar.xz" \
  -o "$libvips_build_dir/vips.tar.xz"
echo "$libvips_sha256  $libvips_build_dir/vips.tar.xz" | sha256sum -c -
tar -xJf "$libvips_build_dir/vips.tar.xz" -C "$libvips_build_dir"
meson setup "$libvips_build_dir/build" "$libvips_build_dir/vips-$libvips_version" \
  --prefix=/usr/local --libdir=lib --buildtype=release \
  -Dintrospection=disabled -Dvapi=false -Dexamples=false \
  -Dheif=enabled -Djpeg-xl=enabled -Dmagick=enabled -Draw=enabled
meson compile -C "$libvips_build_dir/build" -j 4
meson install -C "$libvips_build_dir/build"
