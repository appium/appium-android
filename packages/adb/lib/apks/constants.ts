import {
  Abi_AbiAlias,
  ScreenDensity_DensityAlias,
  TextureCompressionFormat_TextureCompressionFormatAlias as TcfAlias,
} from './proto/targeting_pb.js';

/** ABI platform names to proto aliases (bundletool `AbiName`). */
export const ABI_PLATFORM_TO_ALIAS: Readonly<Record<string, Abi_AbiAlias>> = {
  armeabi: Abi_AbiAlias.ARMEABI,
  'armeabi-v7a': Abi_AbiAlias.ARMEABI_V7A,
  'arm64-v8a': Abi_AbiAlias.ARM64_V8A,
  x86: Abi_AbiAlias.X86,
  x86_64: Abi_AbiAlias.X86_64,
  mips: Abi_AbiAlias.MIPS,
  mips64: Abi_AbiAlias.MIPS64,
  riscv64: Abi_AbiAlias.RISCV64,
};

/** Proto ABI aliases to ABI platform names (reverse of `ABI_PLATFORM_TO_ALIAS`). */
export const ABI_ALIAS_TO_PLATFORM: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(ABI_PLATFORM_TO_ALIAS).map(([name, alias]) => [alias, name]),
);

/** Serving preference, the least preferred first (`TargetingComparators.ARCHITECTURE_ORDERING`). */
export const ARCHITECTURE_ORDERING: readonly Abi_AbiAlias[] = [
  Abi_AbiAlias.ARMEABI,
  Abi_AbiAlias.ARMEABI_V7A,
  Abi_AbiAlias.ARM64_V8A,
  Abi_AbiAlias.X86,
  Abi_AbiAlias.X86_64,
  Abi_AbiAlias.MIPS,
  Abi_AbiAlias.MIPS64,
  Abi_AbiAlias.RISCV64,
];

/** The least preferred first (`TEXTURE_COMPRESSION_FORMAT_ORDERING`). */
export const TEXTURE_COMPRESSION_FORMAT_ORDERING: readonly TcfAlias[] = [
  TcfAlias.UNSPECIFIED_TEXTURE_COMPRESSION_FORMAT,
  TcfAlias.PALETTED,
  TcfAlias.ETC1_RGB8,
  TcfAlias.ETC2,
  TcfAlias.THREE_DC,
  TcfAlias.ATC,
  TcfAlias.LATC,
  TcfAlias.DXT1,
  TcfAlias.S3TC,
  TcfAlias.PVRTC,
  TcfAlias.ASTC,
];

/** GL extensions that imply a supported texture compression format. */
export const GL_EXTENSION_TO_TEXTURE_FORMAT: Readonly<Record<string, TcfAlias>> = {
  GL_KHR_texture_compression_astc_ldr: TcfAlias.ASTC,
  GL_AMD_compressed_ATC_texture: TcfAlias.ATC,
  GL_EXT_texture_compression_dxt1: TcfAlias.DXT1,
  GL_OES_compressed_ETC1_RGB8_texture: TcfAlias.ETC1_RGB8,
  GL_EXT_texture_compression_latc: TcfAlias.LATC,
  GL_OES_compressed_paletted_texture: TcfAlias.PALETTED,
  GL_IMG_texture_compression_pvrtc: TcfAlias.PVRTC,
  GL_EXT_texture_compression_s3tc: TcfAlias.S3TC,
  GL_AMD_compressed_3DC_texture: TcfAlias.THREE_DC,
};

const D = ScreenDensity_DensityAlias;
/** Density values as in `android/configuration.h`. */
export const DEFAULT_DENSITY = 0;
export const MDPI = 160;
export const ANY_DENSITY = 0xfffe;
export const NONE_DENSITY = 0xffff;

/** Proto density aliases to dpi values. */
export const DENSITY_ALIAS_TO_DPI: Readonly<Record<number, number>> = {
  [D.NODPI]: NONE_DENSITY,
  [D.DENSITY_UNSPECIFIED]: DEFAULT_DENSITY,
  [D.LDPI]: 120,
  [D.MDPI]: 160,
  [D.TVDPI]: 213,
  [D.HDPI]: 240,
  [D.XHDPI]: 320,
  [D.XXHDPI]: 480,
  [D.XXXHDPI]: 640,
};

/** `NEW_DELIVERY_TYPE_MANIFEST_TAG` version guard. */
export const NEW_DELIVERY_TYPE_MIN_VERSION = '0.10.2';
/** Minimum SDK level of the sdk sandbox (Android U). */
export const SDK_SANDBOX_MIN_VERSION = 34;
/** Min SDK value that targets pre-release (codename) platforms. */
export const PRE_RELEASE_SDK = 10_000;
/** Prefix of the OpenGL ES version entry in `pm list features`. */
export const GL_ES_VERSION_FEATURE_PREFIX = 'reqGlEsVersion=';
/** Feature name used by conditional modules to require an OpenGL ES version. */
export const CONDITIONAL_MODULES_OPEN_GL_NAME = 'android.hardware.opengles.version';
