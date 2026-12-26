/**
 * The phone's own digests for the sync library. Hermes has none, and in JavaScript they take a second for each
 * megabyte, with the screen standing still.
 */
import { setNativeDigest } from "@freedomscan/sync";
import { CryptoDigestAlgorithm, digest } from "expo-crypto";
import { File } from "expo-file-system";

const NAME = { "SHA-256": CryptoDigestAlgorithm.SHA256, "SHA-1": CryptoDigestAlgorithm.SHA1, MD5: CryptoDigestAlgorithm.MD5 } as const;

setNativeDigest(async (algorithm, data) => new Uint8Array(await digest(NAME[algorithm], data as Uint8Array<ArrayBuffer>)));

/** SHA-256 of a file as lowercase hex, without loading the file: the same as `defaultContentHash` of its bytes. */
export const fileHash = async (uri: string): Promise<string> => (await new File(uri).digest("SHA-256")).toLowerCase();
