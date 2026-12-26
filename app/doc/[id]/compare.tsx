/** 比對文件 for a document: with another one (`?with=<id>`), with an older version of itself (`?version=3`), or with what is chosen here. */
import { useLocalSearchParams } from "expo-router";
import type { PairParams } from "../../../src/lib/differ.ts";
import { Comparison } from "../../../src/ui/differ/screen.tsx";

export default function CompareDocument() {
  const { id, version, one, two, with: other } = useLocalSearchParams<PairParams & Record<string, string>>();
  return <Comparison id={id} version={version} one={one} two={two} with={other} />;
}
