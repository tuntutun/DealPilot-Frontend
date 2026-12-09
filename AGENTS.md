# DealPilot Android app delivery workflow

This repository is part of the DealPilot Android app, alongside `DealPilot-Frontend`, `DealPilot-Algorithm`, and `DealPilot-Backend` (renamed from `DealPilot-BaXianAPP-*` on 2026-12-09; GitHub redirects the old URLs). Each repository has its own remote `test` branch. All three repositories are owned by `tuntutun` at `https://github.com/tuntutun/`; all fetches, pushes, PRs, and delivery commits must target this organization. Do not push app changes to the former personal-account repository URLs. The desktop (PC) repositories of the same names under `FXiao-rob` and the original `DealPilot-Vision2` are historical sources, not this app's delivery targets.

1. Make changes in a feature or fix branch of the corresponding mobile repository. Run the relevant checks.
2. Merge into local `test`, publish that `test` to its own GitHub remote, and verify the remote commit. A local merge alone is insufficient. If publication or remote verification fails, do not deploy.
3. The backend's `repositories.lock.json` must pin frontend and algorithm commits already published on their own remote `test` branches. Merge and publish any lock change through the backend's `test` as well.
4. Only after remote publication has been verified, build from clean backend `test` and its pinned mobile component versions. Deploy that exact artifact to the test phone. Never deploy a working copy or an unpublished commit.
5. Record the three repository commits, remote verification, build result, installed artifact, and device checks. Distinguish local regression checks from real-device validation. Do not report installation or startup checks as full shopping-flow validation.
