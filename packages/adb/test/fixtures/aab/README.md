# .aab fixtures

Test bundles for the `.aab` to universal `.apk` conversion (`lib/aab`).

- The bundles are derived from the test data of [bundletool](https://github.com/google/bundletool) 1.18.3
  (Apache-2.0): `watch-face-from-tool.aab` and `install-time-permanent-modules.aab`.
  The dex files and native libraries are trimmed and the jar signature is removed.
  `watch-face-fused-runtime` additionally sets `dist:fusing include="true"` for the `runtime` module.
  The `-latest` variants have the version of the `BundleConfig` set to the current bundletool one,
  which makes it merge the children of the application elements of the feature modules.
- `asset-suffix-stripping` and `asset-default-suffix-only` add texture format and device tier targeted assets
  with the suffix stripping configured. `bundle-metadata` and `bundle-metadata-legacy` add the baseline profile
  (new and legacy location) and a signed code transparency file (made with a throwaway key).
- `uncompress-dex-q` and `uncompress-dex-t-sdk33` ask for the uncompressed dex files; bundletool still deflates them
  in the universal apk. `uncompress-native-libs` does the same for the native libraries (the manifest decides).
- `oracle.json` lists the entries of the `universal.apk` that `bundletool build-apks --mode=universal` makes of them.

Regenerate everything (needs Java) with
`BUNDLETOOL_JAR=/path/to/bundletool-all-1.18.3.jar AAPT2=/path/to/aapt2 npm run regen:aab-fixtures`.
