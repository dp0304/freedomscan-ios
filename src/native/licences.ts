/** What the app is made of and under which licences: collected by `scripts/licences.mjs`, read when somebody looks. */
import { File } from "expo-file-system";
import { appFile } from "./app-files.ts";

export interface Part {
  name: string;
  version?: string;
  /** SPDX name where there is one: "MIT", "Apache-2.0" … */
  licence: string;
  url?: string;
  /** The copyright lines. */
  holders?: string[];
  /** The packages of a project that has several. */
  members?: string[];
  /** What a network is for (`li.n.<note>`). */
  note?: string;
  /** Places in `texts`; empty when only the project's page has the text. */
  text: number[];
}

export interface Licences {
  /** The app's own licence, a place in `texts`. */
  own: number;
  groups: { id: "models" | "material" | "native" | "code"; items: Part[] }[];
  texts: string[];
}

let loading: Promise<Licences> | undefined;

export function licences(): Promise<Licences> {
  loading ??= (async () => JSON.parse(await new File(await appFile(require("../../assets/licences.bin") as number)).text()) as Licences)().catch((e: unknown) => {
    loading = undefined;
    throw e;
  });
  return loading;
}
