// Read-only helpers for the proto-format XML.
import {InvalidBundleError} from './errors.js';
import type {XmlAttribute, XmlElement, XmlNode} from './proto/Resources_pb.js';

export const ANDROID_NS = 'http://schemas.android.com/apk/res/android';
export const DIST_NS = 'http://schemas.android.com/apk/distribution';
export const NAME_RESOURCE_ID = 0x01010003;

/** The root element of the XML document. */
export function rootElement(node: XmlNode): XmlElement | undefined {
  return node.node.case === 'element' ? node.node.value : undefined;
}

/** The element children, optionally filtered by the element name and namespace. */
export function childElements(el: XmlElement, name?: string, namespaceUri?: string): XmlElement[] {
  const result: XmlElement[] = [];
  for (const child of el.child) {
    if (
      child.node.case === 'element' &&
      (name === undefined || child.node.value.name === name) &&
      (namespaceUri === undefined || child.node.value.namespaceUri === namespaceUri)
    ) {
      result.push(child.node.value);
    }
  }
  return result;
}

export function findChild(el: XmlElement, name: string, namespaceUri = ''): XmlElement | undefined {
  return childElements(el, name, namespaceUri)[0];
}

export function getAttribute(el: XmlElement, name: string, namespaceUri = ''): XmlAttribute | undefined {
  return el.attribute.find((a) => a.name === name && a.namespaceUri === namespaceUri);
}

/** The `android:name` attribute: the attribute is recognized by its resource id, like bundletool does. */
export function getAndroidNameAttribute(el: XmlElement): XmlAttribute | undefined {
  return el.attribute.find((a) => a.namespaceUri === ANDROID_NS && a.resourceId === NAME_RESOURCE_ID);
}

/** The compiled string of the attribute with the raw value as a fallback, like bundletool does it. */
export function getStringValue(attr: XmlAttribute): string {
  const item = attr.compiledItem?.value;
  return item?.case === 'str' ? item.value.value : attr.value;
}

/** The value of `android:name` of the element. */
export function getAndroidName(el: XmlElement): string | undefined {
  const attr = getAndroidNameAttribute(el);
  return attr && getStringValue(attr);
}

/** The compiled boolean value of the attribute, the raw string is ignored like bundletool does. */
export function getBooleanValue(attr: XmlAttribute): boolean {
  const item = attr.compiledItem?.value;
  if (item?.case === 'prim' && item.value.oneofValue.case === 'booleanValue') {
    return item.value.oneofValue.value;
  }
  throw new InvalidBundleError(`The attribute '${attr.name}' is expected to be a boolean, found '${attr.value}'`);
}
