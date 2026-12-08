# Changelog

## Unreleased

### Fixed

- The Indigo sidecar is now stopped when the app exits, and it also shuts itself
  down if its parent dies (crash or SIGKILL), so a dead app can't leave a port
  bound by an orphan process.
- The Indigo sidecar no longer panics when its port is already in use: it picks a
  free port (starting from 9321) and the app discovers it at runtime, so a stale
  instance or a second window can't break image recognition.
- Image recognition (Imago) no longer fails with `TypeError: Load failed` when the
  Indigo API URL contains an explicit port. Works around an upstream `ketcher-core`
  bug in `parametrizeUrl`; see `docs/KETCHER-BUG-parametrizeUrl.md`.

## [0.3.5](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.3.4...chemistry-draw-v0.3.5) (2026-12-08)


### Bug Fixes

* **ci:** hand the build tree back before the perf measurement ([c5852e6](https://github.com/spalax-dev/chemistry_draw/commit/c5852e68228dd47c687e64eda0aac538306415d2))
* **deps:** bump serde_json past the 2026 advisories ([719eb98](https://github.com/spalax-dev/chemistry_draw/commit/719eb988a86f1bc4cfeaff00930f1db9a2e5da70))

## [0.3.4](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.3.3...chemistry-draw-v0.3.4) (2026-12-06)


### Bug Fixes

* **appimage:** make the artifact executable for non-root users ([29d21fe](https://github.com/spalax-dev/chemistry_draw/commit/29d21feddef62c0ddf4effd3bfdfa9fc8817fefc))

## [0.3.3](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.3.2...chemistry-draw-v0.3.3) (2026-12-06)


### Bug Fixes

* **ci:** let verify accept the documented host libs and fix the lock step ([ca35b6e](https://github.com/spalax-dev/chemistry_draw/commit/ca35b6ea3ff1cd0673132acef4dab2a9d930ce4e))

## [0.3.2](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.3.1...chemistry-draw-v0.3.2) (2026-12-05)


### Bug Fixes

* **appimage:** keep the container libs out of the host tree ([c01a8ad](https://github.com/spalax-dev/chemistry_draw/commit/c01a8adb28805ddcaf6221d0ebaff2eaf56be55c))
* **ci:** sync Cargo.lock on the release PR ([d29c4bf](https://github.com/spalax-dev/chemistry_draw/commit/d29c4bf9f748537f76c3cb4e0fe2384545b00c1a))

## [0.3.1](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.3.0...chemistry-draw-v0.3.1) (2026-12-05)


### Bug Fixes

* **appimage:** embed the statically linked type2-runtime ([8daf916](https://github.com/spalax-dev/chemistry_draw/commit/8daf916af12055de51bffda6f993286e4eb9693c))
* **appimage:** keep the Wayland client stack on the host ([52f2162](https://github.com/spalax-dev/chemistry_draw/commit/52f216209c84a10fe13beff6950c795cd9493948))
* **appimage:** patch the real WebKit library when relocating helpers ([f4a59cb](https://github.com/spalax-dev/chemistry_draw/commit/f4a59cb2e65c6e537ad090126fa0fb9a07cdd5ca))
* **appimage:** seed the primer runtime and zstd payload ([c1c097f](https://github.com/spalax-dev/chemistry_draw/commit/c1c097f151db157e10b284b1d6f3d7590f752482))

## [0.3.0](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.2.0...chemistry-draw-v0.3.0) (2026-12-05)


### Features

* **backlog:** sync the GitHub Project from BACKLOG.md ([4ef19a8](https://github.com/spalax-dev/chemistry_draw/commit/4ef19a8232e96d946c1feed0c15d72a8a280a695))


### Bug Fixes

* **app:** start without a sidecar and report it clearly ([c0b0746](https://github.com/spalax-dev/chemistry_draw/commit/c0b0746737f7abcd4ee6dc8f741e4603dd6f30b7))
* **backlog:** close done stories when the issue is first created ([8f25ae7](https://github.com/spalax-dev/chemistry_draw/commit/8f25ae74447ea8d24f50ffc0411f9a8f345d7c12))
* **backlog:** drop the duplicated how-to and add the GitHub mirror ([22fe177](https://github.com/spalax-dev/chemistry_draw/commit/22fe177cea0a4f61d89e312ef6707836c6fd2823))
* **ci:** compare backlog blobs with cmp, not git diff paths ([b67916b](https://github.com/spalax-dev/chemistry_draw/commit/b67916b02ea4a5067c958bfc47a415a79f4ccb8f))
* **ci:** let release PR checks run and gate the AppImage ([e021894](https://github.com/spalax-dev/chemistry_draw/commit/e0218940a72a408c1c5339b27f71eda323807b2c))
* **ci:** use checkout@v7 and pin cross-spawn past the advisory ([0422ce1](https://github.com/spalax-dev/chemistry_draw/commit/0422ce1118c33648df6c852d50232220c90f47b5))
* **deps:** patch cookie in the 0.x lock (RUSTSEC-2026-0594) ([fdf2f75](https://github.com/spalax-dev/chemistry_draw/commit/fdf2f757ec500e6e37cab1bb2771ad14b9b7a2dd))

## [0.2.0](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.1.8...chemistry-draw-v0.2.0) (2026-11-22)


### Features

* adopt Ketcher 3.21 with the multi-language build ([49e920a](https://github.com/spalax-dev/chemistry_draw/commit/49e920a0a01a346af34ad5fcb8c2eaf6f0ffeb74))
* pin Indigo 1.49.0 on Linux and Windows ([4551e1f](https://github.com/spalax-dev/chemistry_draw/commit/4551e1f08f58807a3d18cf5fced5f41a7a1d38a7))


### Bug Fixes

* **ci:** do not require native libs in the policy test ([66e95ac](https://github.com/spalax-dev/chemistry_draw/commit/66e95acd9823792c4cddc43960db7aceee54196b))

## [0.1.8](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.1.7...chemistry-draw-v0.1.8) (2026-11-20)


### Features

* **app:** backstage view with real settings and About ([0e12b72](https://github.com/spalax-dev/chemistry_draw/commit/0e12b72ccf2f7ad5126e07c43c641be80e47fd6b))
* **app:** backstage welcome, real templates and recent structures ([5570a20](https://github.com/spalax-dev/chemistry_draw/commit/5570a20d827fe2b49963de44735313ef080faebc))
* **app:** document tabs with per-tab autosave ([b2ec8e1](https://github.com/spalax-dev/chemistry_draw/commit/b2ec8e19f18e09864a8fd959b19dc351db361685))
* **app:** four-section backstage rail and structure-only template previews ([8e5099a](https://github.com/spalax-dev/chemistry_draw/commit/8e5099a8d4730757bc998fe54da1c6c7432e5bd4))
* **app:** named project opens, File menu and one-tab-per-path ([1b117fe](https://github.com/spalax-dev/chemistry_draw/commit/1b117feb8db5a1f33c2006e3e6ca8a601d6b842e))
* **app:** rich Open section and expanded template previews ([a482b3f](https://github.com/spalax-dev/chemistry_draw/commit/a482b3fc1dda713ca8b76d2058da05ffc5f06992))


### Bug Fixes

* **app:** simplify the close prompt into a discard confirmation ([11a0da0](https://github.com/spalax-dev/chemistry_draw/commit/11a0da0c915aa5f17652f8299945f1e350b9b4b5))
* **app:** single 1px tab separator with a white active tab ([f25ac94](https://github.com/spalax-dev/chemistry_draw/commit/f25ac945f8d23fc5adb612006973203e09e20f5b))

## [0.1.7](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.1.6...chemistry-draw-v0.1.7) (2026-11-13)


### Features

* **app:** .ket-first document workflow in Ketcher's toolbar ([981f081](https://github.com/spalax-dev/chemistry_draw/commit/981f081e5bbc73438825ebd359fb3a4e66c3727b))


### Bug Fixes

* **app:** grant fs scope for autosave and restored documents ([b65e2c2](https://github.com/spalax-dev/chemistry_draw/commit/b65e2c270e99eaba05f53b8c9785bf8a41b58e5a))
* **app:** match Ketcher's native modal backdrop and panel ([1c77f2f](https://github.com/spalax-dev/chemistry_draw/commit/1c77f2fc20796d05af6b794347b4834864a4a9fe))
* **build:** stop bundling host font libraries ([01a1b4f](https://github.com/spalax-dev/chemistry_draw/commit/01a1b4f2b0aa652b1ede58e8f9a46a98a3323f60))
* **ci:** use pnpm 11 in quality workflow ([c18046c](https://github.com/spalax-dev/chemistry_draw/commit/c18046c584a32c5e90d99bc756f7a039a00aa822))
* **ketcher:** guard missing half-bonds in ReBond ([15f4b38](https://github.com/spalax-dev/chemistry_draw/commit/15f4b38ce33434e9105615a3f95de777aa7da512))

## [0.1.6](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.1.5...chemistry-draw-v0.1.6) (2026-11-04)


### Bug Fixes

* **windows:** bundle the WebView2 offline installer ([9252651](https://github.com/spalax-dev/chemistry_draw/commit/925265150d89283ecd62e32bf7c80250508e4ee4))
* **windows:** install per-machine so WebView2 is visible to every user ([c78ecc4](https://github.com/spalax-dev/chemistry_draw/commit/c78ecc49859d9a752c32c24ee67fd7a41c5fc748))
* **windows:** revert to the 0.1.5 WebView2 behaviour ([8ae8c64](https://github.com/spalax-dev/chemistry_draw/commit/8ae8c64b2b5618539f89197f0f3a5a3ab01e7b11))


### Miscellaneous

* **main:** release chemistry-draw 0.1.6 ([#7](https://github.com/spalax-dev/chemistry_draw/issues/7)) ([f046b62](https://github.com/spalax-dev/chemistry_draw/commit/f046b6271052d6ed514ef595a764e17e1aaa1e6b))
* **main:** release chemistry-draw 0.1.7 ([#8](https://github.com/spalax-dev/chemistry_draw/issues/8)) ([6faf858](https://github.com/spalax-dev/chemistry_draw/commit/6faf8588ac60dc5a9372b46a7c8729c25c45d729))
* **release:** roll the version metadata back to 0.1.5 ([a927464](https://github.com/spalax-dev/chemistry_draw/commit/a92746455e6a3366fdb9ca54a7df25bf0e5582e5))

## [0.1.5](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.1.4...chemistry-draw-v0.1.5) (2026-11-03)


### Features

* **release:** publish the Windows installer with GitHub Releases ([0de4e47](https://github.com/spalax-dev/chemistry_draw/commit/0de4e4756486c915152399e0accc33223c796c10))

## [0.1.4](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.1.3...chemistry-draw-v0.1.4) (2026-11-03)


### Features

* **windows:** add a Windows NSIS build without Imago ([e9c6982](https://github.com/spalax-dev/chemistry_draw/commit/e9c698217f816b04621bedf85a765b8a49645aba))


### Bug Fixes

* **build:** align tauri-plugin-log with its npm package ([10d4527](https://github.com/spalax-dev/chemistry_draw/commit/10d45273f55eb0b075273d9bba1eef35cc71c0f3))
* **build:** align the Tauri JS packages with the tauri 2.12 crate ([5462ef9](https://github.com/spalax-dev/chemistry_draw/commit/5462ef9d8e9f8d6ca5dcac8f14f94f15f0ebb700))
* **build:** sync Cargo.lock with tauri-plugin-log 2.10.1 ([d131fb0](https://github.com/spalax-dev/chemistry_draw/commit/d131fb0e3a21faa9d0d13471e9f132ae7837c76b))


### Documentation

* record Windows CI evidence and close activities ([0a37aac](https://github.com/spalax-dev/chemistry_draw/commit/0a37aac313f909092fdcd6966030b8916022ad61))

## [0.1.3](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.1.2...chemistry-draw-v0.1.3) (2026-11-03)


### Features

* **observability:** log frontend and sidecar to rotating files, add /v2/health ([2fa7adc](https://github.com/spalax-dev/chemistry_draw/commit/2fa7adccedfe52255983d6fe92b80dd6c89150b3))


### Miscellaneous

* **quality:** add a harness with formatters and linters for every language ([e2593a6](https://github.com/spalax-dev/chemistry_draw/commit/e2593a6e28078571ca08aa917c3ff8fa115fa198))
* sync Cargo.lock with 0.1.1 version bump ([3d67256](https://github.com/spalax-dev/chemistry_draw/commit/3d67256eb64e36fe48564e8aba45907ee5cf8388))
* sync workspace Cargo.lock and drop the stale src-tauri one ([7c71e43](https://github.com/spalax-dev/chemistry_draw/commit/7c71e43fab359f466a3610492f3cda6920c06706))


### Documentation

* **ketcher:** record upstream fix (epam/ketcher[#12552](https://github.com/spalax-dev/chemistry_draw/issues/12552)) and why the patch stays ([c9435d9](https://github.com/spalax-dev/chemistry_draw/commit/c9435d9eab08a53070e521143442ee27920f68c3))

## [0.1.2](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.1.1...chemistry-draw-v0.1.2) (2026-10-31)


### Bug Fixes

* **appimage:** assemble the AppDir ourselves instead of linuxdeploy ([f873d3b](https://github.com/spalax-dev/chemistry_draw/commit/f873d3b571657cfc1542c4ea8bfd221cac222aa8))

## [0.1.1](https://github.com/spalax-dev/chemistry_draw/compare/chemistry-draw-v0.1.0...chemistry-draw-v0.1.1) (2026-10-31)


### Features

* .deb packaging with bundled shared libs, FHS-compliant ([d862a12](https://github.com/spalax-dev/chemistry_draw/commit/d862a12d7a8135b3434a3ac53a36f69cda0afcd3))
* AppImage build with Tauri bundler + fix CJS interop ([e24fd34](https://github.com/spalax-dev/chemistry_draw/commit/e24fd341380e92cc9a9ca103a3baecaae2a8a0a4))
* basic image-to-structure recognition with EPAM Imago v2 ([2fc888f](https://github.com/spalax-dev/chemistry_draw/commit/2fc888f3bf1b401393d9f685b6894155a4d72427))


### Bug Fixes

* add use tauri::Manager import (needed for app.path() in release mode) ([1c264cf](https://github.com/spalax-dev/chemistry_draw/commit/1c264cfb18e51bc1dc4b31ee69d94644db099bcf))
* bundle transitive deps from Docker, fix webview black screen on Wayland ([046aaee](https://github.com/spalax-dev/chemistry_draw/commit/046aaeed05b87e5ab199d0fead7a4e94fcd9dbaf))
* default check types to ['valence'] when Ketcher sends empty array ([9bf4b6f](https://github.com/spalax-dev/chemistry_draw/commit/9bf4b6f3bc6bed9271cf83c4ba66adfb4db62ef3))
* editor now fills the whole window. missing height:100% on #root was causing Ketcher to render at zero height ([50b082f](https://github.com/spalax-dev/chemistry_draw/commit/50b082f2f8faefc4b60407d7f420292f094534aa))
* **ketcher:** work around parametrizeUrl consuming the URL port ([e3fca33](https://github.com/spalax-dev/chemistry_draw/commit/e3fca337ac7931ba73439e1f852b3a3a12b48e8a))
* native save dialog, PNG/SVG render, calculate CIP, error alerts, test audit ([5ecd4e0](https://github.com/spalax-dev/chemistry_draw/commit/5ecd4e03858064bf8209ea367abf1e1c8d294aec))
* remove dir from build-sidecar task, workspace target is at project root ([e37df11](https://github.com/spalax-dev/chemistry_draw/commit/e37df116146ec61c05d1ac993bcd4641f5e45cef))
* restore missing request logs in sidecar handlers, fix Ketcher editor window sizing, add TODO.md ([0a7efb5](https://github.com/spalax-dev/chemistry_draw/commit/0a7efb52910f9e7b95eb1677257f3b9ef67134cc))
* **sidecar:** free port on busy bind and stop the child with the app ([a50771e](https://github.com/spalax-dev/chemistry_draw/commit/a50771e0937e822a8decbc8d058174e153e3ed03))


### Miscellaneous

* add base proyect and installed libindigo backend to write sidecard ([3fda79f](https://github.com/spalax-dev/chemistry_draw/commit/3fda79fcbc7a271d29c2f03e81b851687f850212))
* Add initial PKGBUILD for Arch Linux support (AUR submission pending) ([9846bc1](https://github.com/spalax-dev/chemistry_draw/commit/9846bc14fc92b84bde6155402aea31384ee13549))
* build native libs from source with Docker (glibc 2.35) ([752d444](https://github.com/spalax-dev/chemistry_draw/commit/752d44455a779751ff97219aef6aa6e2dadbf634))
* ignore sidecar/target build artifacts ([79c3ef3](https://github.com/spalax-dev/chemistry_draw/commit/79c3ef35eb5d562034746f48de1089094b53acc5))
* remove android and ios icon directories ([0cf0a62](https://github.com/spalax-dev/chemistry_draw/commit/0cf0a62115ae066582e328cdddbe40b43092cd68))
* remove stray test file ([79ae467](https://github.com/spalax-dev/chemistry_draw/commit/79ae467aa96fdc8d02e2c9ee2380eee74c694442))
* silence rustc warnings with dead_code annotations and _ prefix on unused FFI ([8c23fcc](https://github.com/spalax-dev/chemistry_draw/commit/8c23fccc8fb9081eb70cfc771cdb4b0446acd667))
* update TODO, mark .deb packaging as done ([5b83ad5](https://github.com/spalax-dev/chemistry_draw/commit/5b83ad58e7589d4c83595445264b7d90a9723fa5))


### Documentation

* rewrite README as Chemistry Draw project description ([47d545d](https://github.com/spalax-dev/chemistry_draw/commit/47d545d0f1096b4c487ed8573673c63f9f59a263))
* update README with logo, features and development guide ([be08dbe](https://github.com/spalax-dev/chemistry_draw/commit/be08dbec22e40e50fc2329b0debdb4de1a0cf918))
* update README with new features (save dialog, render, CIP, validation) ([8950320](https://github.com/spalax-dev/chemistry_draw/commit/89503206f3f8874a087e19be6f8f7c5d3bc5d94a))


### Code Refactoring

* move sidecar into src-tauri/, reorganise with layered architecture ([45993b6](https://github.com/spalax-dev/chemistry_draw/commit/45993b68fa30e7966af2e4725ae9ceca2dcb8e82))

## 0.1.0

- Initial release
