# @appium/xpath2-processor

The [PsychoPath XPath 2.0 processor](https://eclipse.googlesource.com/sourceediting/webtools.sourceediting.git) from Eclipse WTP, vendored once and shared by the Appium Android servers (`appium-uiautomator2-server`, and the Espresso server).

This is a private monorepo package: it is not published to npm. It is versioned by Lerna with the other packages, and the Gradle artifacts are served by [JitPack](https://jitpack.io).

## Coordinates

```kotlin
repositories {
    maven {
        url = uri("https://jitpack.io")
        content { includeGroup("com.github.appium.appium-android") }
    }
}

dependencies {
    implementation("com.github.appium.appium-android:xpath2-processor:<version>")
}
```

The build publishes two modules (`xpath2-processor` and an empty `xpath2-bom`); JitPack only uses the `com.github.appium.appium-android:<artifact>` form when a build publishes more than one.

## Documentation

- [Limiting the time and memory of an expression](./docs/evaluation-limits.md): `EvaluationLimits`, for clients that evaluate expressions of untrusted users.
- [Bundled dependencies](./docs/bundled-dependencies.md): the shaded Xerces and java-cup, and `DocumentLoader`.
- [Vendored sources](./docs/vendoring.md): the upstream commit, and the local changes to re-apply when re-vendoring.
- [Development](./docs/development.md): building, local use from `appium-uiautomator2-server`, releases.
- [Testing](./docs/testing.md): the upstream PsychoPath suite and the shaded jar tests.

## License and notice

This component is **PsychoPath XPath 2.0 Processor** from the Eclipse Web Tools Platform.

- **License:** [Eclipse Public License 2.0](https://www.eclipse.org/legal/epl-2.0/) (EPL-2.0). Source files retain their original copyright headers (`SPDX-License-Identifier: EPL-2.0`).
- **About / redistribution notice:** [`org.eclipse.wst.xml.xpath2.processor/about.html`](./org.eclipse.wst.xml.xpath2.processor/about.html) (upstream “About This Content” text, unchanged).
- **Bundle metadata:** [`plugin.properties`](./org.eclipse.wst.xml.xpath2.processor/plugin.properties), [`META-INF/MANIFEST.MF`](./org.eclipse.wst.xml.xpath2.processor/META-INF/MANIFEST.MF).

`about.html`, `plugin.properties`, and `META-INF/` are included in the built JAR, matching the upstream Eclipse bundle layout.


