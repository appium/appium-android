import {clone, type DescMessage, type MessageShape} from '@bufbuild/protobuf';
import {reflect, type ReflectList, type ReflectMessage} from '@bufbuild/protobuf/reflect';

/** The source of a resource table entry. */
export const RESOURCE_SOURCE_TYPE = 'aapt.pb.Source';
/** The line and column of an XML node, attribute or namespace. */
export const XML_SOURCE_TYPE = 'aapt.pb.SourcePosition';

function clearSources(msg: ReflectMessage, typeName: string): void {
  for (const field of msg.fields) {
    if (!msg.isSet(field)) {
      continue;
    }
    if (field.fieldKind === 'message') {
      if (field.message.typeName === typeName) {
        msg.clear(field);
      } else {
        clearSources(msg.get(field) as ReflectMessage, typeName);
      }
    } else if (field.fieldKind === 'list' && field.listKind === 'message') {
      for (const item of msg.get(field) as ReflectList<ReflectMessage>) {
        clearSources(item, typeName);
      }
    }
  }
}

/** Clears all the fields of the given message type (a source) of the message in place, recursively. */
export function stripSourceReferences<D extends DescMessage>(
  schema: D,
  message: MessageShape<D>,
  sourceType: string,
): void {
  clearSources(reflect(schema, message), sourceType);
}

/** A copy of the XML element without the line and column information. */
export function withoutSources<D extends DescMessage>(schema: D, message: MessageShape<D>): MessageShape<D> {
  const copy = clone(schema, message);
  stripSourceReferences(schema, copy, XML_SOURCE_TYPE);
  return copy;
}

/** Parses the `major.minor.patch` version, the unparsable parts are zeros. */
export function parseVersion(version: string): [number, number, number] {
  const parts = version
    .split(/[.-]/)
    .slice(0, 3)
    .map((p) => parseInt(p, 10));
  return [0, 1, 2].map((i) => (Number.isNaN(parts[i]) ? 0 : (parts[i] ?? 0))) as [number, number, number];
}

/** Whether the version is the same or newer than the given one (bundletool `VersionGuardedFeature`). */
export function isVersionAtLeast(version: string, required: string): boolean {
  const actual = parseVersion(version);
  const wanted = parseVersion(required);
  for (let i = 0; i < 3; i++) {
    if (actual[i] !== wanted[i]) {
      return actual[i] > wanted[i];
    }
  }
  return true;
}
