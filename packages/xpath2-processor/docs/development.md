# Development

## Developing against a local copy

`appium-uiautomator2-server` uses the released JitPack artifact. To build against the checked-out sources instead, pass `-PxpathLocal` to Gradle (or set `XPATH2_LOCAL=1`), which enables a composite build, see its `settings.gradle.kts`. The included build runs under the Gradle version of the consuming build, which has to be 9 or newer (the processor uses the Shadow plugin 9).


## Build the JAR

```bash
npm run build --workspace @appium/xpath2-processor   # ./gradlew shadowJar
```

The output (the shaded jar) is written to `build/libs/`.


## Releases

1. Lerna bumps `package.json` and, through the `version` script, `xpath2Version` in `gradle.properties`.
2. The release workflow creates a plain `vX.Y.Z` tag for that version (JitPack ignores Lerna's `name@X.Y.Z` tags) and requests the artifact from JitPack so it is built before anyone depends on it.

`jitpack.yml` at the repository root builds the package with `./gradlew clean publishToMavenLocal -x test` on JDK 17. Run `npm run package:local --workspace @appium/xpath2-processor` to reproduce it locally (installs into `~/.m2`).
