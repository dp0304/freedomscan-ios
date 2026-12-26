/** Taking a result along: this page or all of them, as a message or as a file that is shared or put on the phone. */
import type { IconArt } from "@freedomscan/ui/art/native";
import type { HueName } from "@freedomscan/ui/tokens";
import { useRef, useState } from "react";
import { Share, View } from "react-native";
import type { DocumentRecord } from "../../lib/library/types.ts";
import type { OutFile } from "../../native/deliver.ts";
import { useApp } from "../../state/app.tsx";
import { HueTile } from "../art.tsx";
import type { Delivery } from "../deliver.tsx";
import { toastError } from "../errors.ts";
import type { IconName } from "../icons.tsx";
import { IconButton, Segmented, Sheet, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { BusyOverlay } from "../progress.tsx";
import { maySend } from "../sensitive.ts";
import { useTheme } from "../theme.ts";

export interface ShareFormat<F extends string> {
  id: F;
  label: string;
  icon: IconName;
  hue: HueName;
  /** Words for a message: there is no file to put on the phone. */
  message?: boolean;
}

export function ShareSheet<F extends string>({
  visible,
  onClose,
  title,
  formats,
  doc,
  count,
  whole = true,
  delivery,
  art,
  make,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  formats: readonly ShareFormat<F>[];
  doc: DocumentRecord;
  /** Pages of the document. */
  count: number;
  /** All pages can be had, not only the one in view. */
  whole?: boolean;
  delivery: Delivery;
  art: IconArt;
  /** Files, or the text of a message. Null: nothing came of it, and the screen says why. */
  make: (format: F, scope: "page" | "all", signal: AbortSignal, onProgress: (value: number | null) => void) => Promise<readonly OutFile[] | string | null>;
}) {
  const { t } = useApp();
  const { c } = useTheme();
  const [scope, setScope] = useState<"page" | "all">("page");
  const [busy, setBusy] = useState<{ value: number | null } | null>(null);
  const stop = useRef<AbortController | null>(null);
  const many = count > 1 && whole;

  const run = (format: ShareFormat<F>, how: "share" | "save") => {
    onClose();
    const c = (stop.current = new AbortController());
    // The sheet has to be gone before the system's own window opens.
    setTimeout(() => {
      void (async () => {
        try {
          const wait = setTimeout(() => setBusy({ value: null }), format.message ? 500 : 0);
          const made = await make(format.id, many ? scope : count > 1 ? "page" : "all", c.signal, (value) => setBusy({ value })).finally(() => clearTimeout(wait));
          setBusy(null);
          if (made === null || c.signal.aborted) return;
          if (typeof made === "string") {
            if (await maySend(t, [doc])) await Share.share({ message: made });
          } else await (how === "save" ? delivery.save(made) : delivery.share(made));
        } catch (e) {
          if (!c.signal.aborted) toastError(t, e, doc.title);
        } finally {
          setBusy(null);
        }
      })();
    }, 320);
  };

  return (
    <>
      <Sheet visible={visible} onClose={onClose} title={title} closeLabel={t("common.close")}>
        <View style={{ gap: 14 }}>
          {many ? (
            <Segmented
              options={[
                { value: "page", label: t("rd.out.page") },
                { value: "all", label: t("rd.out.all", { count }) },
              ]}
              value={scope}
              onChange={setScope}
            />
          ) : null}
          <View style={{ marginHorizontal: -8 }}>
            {formats.map((f) => (
              <View key={f.id} style={{ flexDirection: "row", alignItems: "center" }}>
                <Press accessibilityRole="button" accessibilityLabel={`${t("common.share")}: ${t(f.label)}`} onPress={() => run(f, "share")} feedback="highlight" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 14, minHeight: 60, paddingHorizontal: 8, borderRadius: 14, overflow: "hidden" }}>
                  <HueTile icon={f.icon} hue={f.hue} size={40} />
                  <Txt v="callout" style={{ flex: 1 }}>
                    {t(f.label)}
                  </Txt>
                </Press>
                {f.message ? null : <IconButton icon="download" label={`${t("rd.out.save")}: ${t(f.label)}`} size={48} color={c.textSecondary} onPress={() => run(f, "save")} />}
              </View>
            ))}
          </View>
        </View>
      </Sheet>
      <BusyOverlay
        visible={busy !== null}
        art={art}
        title={t("rd.out.working")}
        value={busy?.value ?? null}
        cancelLabel={t("common.cancel")}
        onCancel={() => {
          stop.current?.abort();
          setBusy(null);
        }}
      />
    </>
  );
}
