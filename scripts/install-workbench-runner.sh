#!/usr/bin/env bash
set -euo pipefail

repo_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
destination=${1:-${XDG_DATA_HOME:-$HOME/.local/share}/engineering-workbench/bin}
runner_revision=e6d49287de1d9220b5e8aab90882343c3795748c
runner_archive_sha256=fe012e8df137ec3b06b308c3defab32afe39eb642bed22e1175953ae766ecec9
runner_jobs=${WORKBENCH_RUNNER_BUILD_JOBS:-2}

for tool in cargo curl git install tar; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    printf 'Required to build the pinned Runner daemon: %s\n' "$tool" >&2
    exit 1
  fi
done

workbench_runner_source=$(mktemp -d)
trap 'rm -r -- "$workbench_runner_source"' EXIT
curl -fLSs --retry 2 --connect-timeout 15 --max-time 240 \
  "https://codeload.github.com/yicheng47/runner/tar.gz/$runner_revision" \
  -o "$workbench_runner_source/runner.tar.gz"

if command -v sha256sum >/dev/null 2>&1; then
  runner_digest=$(sha256sum "$workbench_runner_source/runner.tar.gz")
else
  runner_digest=$(shasum -a 256 "$workbench_runner_source/runner.tar.gz")
fi
if [[ ${runner_digest%% *} != "$runner_archive_sha256" ]]; then
  printf 'Pinned Runner source checksum does not match.\n' >&2
  exit 1
fi

tar -xzf "$workbench_runner_source/runner.tar.gz" -C "$workbench_runner_source" --strip-components 1
runner_patch_dir=$repo_dir/apps/eta/src/execution/runner/upstream
git -C "$workbench_runner_source" apply --check "$runner_patch_dir/strict-resume.patch"
git -C "$workbench_runner_source" apply "$runner_patch_dir/strict-resume.patch"
cp "$runner_patch_dir/Cargo.headless.lock" "$workbench_runner_source/Cargo.lock"

(
  cd "$workbench_runner_source"
  cargo build --locked --release --jobs "$runner_jobs" --target-dir "$workbench_runner_source/target" \
    -p runner-cli --bin runner-agent-cli
)

mkdir -p -- "$destination"
install -m 0755 "$workbench_runner_source/target/release/runner-agent-cli" "$destination/runner"
install -m 0755 "$workbench_runner_source/target/release/runner-agent-cli" "$destination/runnerd"
install -m 0644 "$workbench_runner_source/LICENSE" "$destination/LICENSE.runner"
printf 'Installed Runner CLI and daemon in %s\n' "$destination"
