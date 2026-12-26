import { useLocalSearchParams } from "expo-router";
import { MergeTool } from "../../../src/ui/merge-tool.tsx";

/** This document and others that are added here; `?ids=a,b` from a selection. */
export default function MergeWith() {
  const { id, ids } = useLocalSearchParams<{ id: string; ids?: string }>();
  return <MergeTool ids={ids ? ids.split(",").filter(Boolean) : [id]} />;
}
