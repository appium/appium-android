// bundletool keeps modules in Java hash maps, so the order in which the modules are fused
// (and hence the order of the merged resources and the dex file names) is the hash order of their names.

/** `String.hashCode()` of Java. */
function javaStringHash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) {
    h = (Math.imul(h, 31) + value.charCodeAt(i)) | 0;
  }
  return h;
}

/** `hashCode()` of the AutoValue class `BundleModuleName` with a single `name` property. */
function moduleNameHash(name: string): number {
  return (1000003 ^ javaStringHash(name)) | 0;
}

/**
 * Orders the module names the way an iteration over a Java `HashMap` with these keys would do it.
 *
 * @param names - The names in the order of insertion
 * @param initialCapacity - The (power of two) initial table size of the map
 */
export function javaHashMapOrder(names: readonly string[], initialCapacity: number): string[] {
  let capacity = initialCapacity;
  // Like HashMap, the table is doubled each time the size exceeds 3/4 of its capacity
  while (names.length > capacity * 0.75) {
    capacity *= 2;
  }
  const bucket = (name: string) => {
    const h = moduleNameHash(name);
    return (h ^ (h >>> 16)) & (capacity - 1);
  };
  // Array.prototype.sort is stable, so the names of the same bucket stay in the insertion order
  return [...names].sort((a, b) => bucket(a) - bucket(b));
}

/** The order of `new HashMap<>()`, which is used to collect the modules of a bundle. */
export const hashMapOrder = (names: readonly string[]) => javaHashMapOrder(names, 16);

/** The order of Guava's `ArrayListMultimap.create()`, whose key map is sized for 12 keys. */
export const multimapKeyOrder = (names: readonly string[]) => javaHashMapOrder(names, 32);
