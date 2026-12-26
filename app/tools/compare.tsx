/** 比對文件 from the toolbox: `?one=` and `?two=` are papers, `<id>` or `<id>@<version>`. */
import { useLocalSearchParams } from "expo-router";
import type { PairParams } from "../../src/lib/differ.ts";
import { Comparison } from "../../src/ui/differ/screen.tsx";

export default function CompareTool() {
  const { one, two } = useLocalSearchParams<PairParams & Record<string, string>>();
  return <Comparison one={one} two={two} />;
}
