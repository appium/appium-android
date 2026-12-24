# Bundled dependencies

The published jar is self-contained: Xerces and java-cup-runtime are bundled with the processor and relocated into the `io.appium.xpath2.shaded` package (Gradle `shadowJar`), so the POM has no dependencies. This keeps them from clashing with copies of the same libraries in the process the processor is loaded into (the Espresso server shares a process and a classloader with the application under test).

- The parts of the DOM API that Android lacks (`org.w3c.dom.events`, `traversal`, `ranges`, `html`, `css`, `stylesheets`, `views`, `xpath`) are relocated as well. `org.w3c.dom`, `org.xml.sax` and `javax.xml` come from the platform and are not bundled.
- `META-INF/services` is dropped, so the JAXP factories of the host process are not affected.
- Because Xerces is relocated, do not import `org.apache.xerces` in the code that uses the processor. Use `io.appium.xpath2.DocumentLoader.parse(InputStream)` to parse the XML that expressions are evaluated against.
- `DocumentLoader` rejects DOCTYPE declarations. The upstream loaders (`DOMBuilder`, `XercesLoader`) are left as they are, since the conformance tests need DTDs, and are not reachable from an expression with the default contexts.
- `./gradlew shadedTest` runs smoke tests against the shaded jar only.
- The jar carries the `META-INF/LICENSE` and `NOTICE` of Apache Xerces (Apache-2.0), which is bundled along with java-cup-runtime (CUP license) and the DOM interfaces of `xml-apis`.
