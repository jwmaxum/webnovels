# WalletConnect browser distribution

Install the pinned build input with npm ci --prefix scripts/walletconnect --ignore-scripts.
The browser asset is the unmodified dist/index.umd.js from @walletconnect/sign-client.
The package lock pins its registry tarball and integrity. Keep the app root free of SDK build dependencies.
On upgrade, copy the UMD file and LICENSE.md into public/vendor/walletconnect, update the version in the loader and tests, regenerate the SHA-256 and SHA-384 manifest entries and the wcBridge integrity attribute. Run the stage 19 and 39 suites. The community license and notice are distributed with the browser asset.
