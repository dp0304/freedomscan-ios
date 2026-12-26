/**
 * Reading formulas on the phone, without an account or a network once the model is there. Importing
 * this file puts the model into the list of offline models and makes it a reader of the formula tool.
 *
 * The network runs in one call per picture, tokens and all: its graph comes with the app and finds
 * its weights in the downloaded files, which is why it is copied next to them.
 */
import { File } from "expo-file-system";
import { FORMULA_MODEL } from "../../freedomscan/packages/ocr/src/formula/model.ts";
import { readFormula, type FormulaNet } from "../../freedomscan/packages/ocr/src/formula/read.ts";
import { registerFormulaReader, type ReadFormula } from "../lib/formula/engine.ts";
import { appFile } from "./app-files.ts";
import { engine } from "./engine/index.ts";
import { InferenceError, isAvailable, loadModel, runModel } from "./inference.ts";
import { filePack, offlineModels, packUri } from "./models.ts";

export const FORMULA_PACK = "formula";

/** Once per start of the app: an update may bring another graph. */
let laid: { beside: string; uri: Promise<string> } | null = null;
function graph(): Promise<string> {
  const beside = packUri(FORMULA_PACK, FORMULA_MODEL.files[0]!.name);
  if (!beside) return Promise.reject(new InferenceError("The formula model is not on this phone", "model"));
  if (laid?.beside === beside && new File(new File(beside).parentDirectory, FORMULA_MODEL.graph).exists) return laid.uri;
  const uri = (async () => {
    const from = await appFile(require("../../assets/models/formula.onnx") as number);
    const to = new File(new File(beside).parentDirectory, FORMULA_MODEL.graph);
    if (to.exists) to.delete();
    await new File(from).copy(to);
    return to.uri;
  })();
  laid = { beside, uri };
  uri.catch(() => (laid = null));
  return uri;
}

const net = (signal: AbortSignal): FormulaNet<string> => ({
  async run(uri, limit) {
    // Costs nothing while it is loaded.
    await loadModel(FORMULA_PACK, await graph());
    const { outputs } = await runModel({
      id: FORMULA_PACK,
      inputs: { picture: { image: uri, width: 384, height: 384, order: "gray", mean: 0.5, std: 0.5 }, limit: { data: [limit], dtype: "int64", dims: [] } },
      outputs: { ids: { as: "raw" }, probs: { as: "raw" } },
      signal,
    });
    return { ids: outputs.ids.data, probs: outputs.probs.data as Float32Array };
  },
});

if (isAvailable) {
  offlineModels.register(filePack({ id: FORMULA_PACK, group: "formula", label: "fm.model", desc: "fm.model.d", files: FORMULA_MODEL.files }));
  registerFormulaReader({
    id: FORMULA_PACK,
    offline: true,
    single: true,
    async read(pictures, { signal, onPart }) {
      const found: ReadFormula[] = [];
      for (const [picture, { uri }] of pictures.entries()) {
        const { tex, trust } = await readFormula(net(signal), await engine.call("formula.squares", { uri }, { signal }));
        if (trust !== "none") found.push({ picture, tex, ...(trust === "check" ? { doubt: true } : {}) });
        onPart?.([...found]);
      }
      return found;
    },
  });
}
