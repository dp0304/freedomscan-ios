/** 存成聯絡人: what was read on the card, on its way to the phone's own address book, where it can be corrected. */
import { View } from "react-native";
import { fileName } from "../../lib/pictures/names.ts";
import { vcardOf, type CardContact } from "../../lib/read/contact.ts";
import { actOnCode } from "../../native/codes.ts";
import { writeCacheFile } from "../../native/files.ts";
import { useApp } from "../../state/app.tsx";
import type { Delivery } from "../deliver.tsx";
import { toastError } from "../errors.ts";
import { Surface } from "../ground.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Button, Sheet, Txt } from "../kit.tsx";
import { useHue } from "../art.tsx";
import { useTheme } from "../theme.ts";
import { MAIN_WAY, WAY, Ways } from "./panel.tsx";

export function ContactSheet({ contact, visible, onClose, delivery }: { contact: CardContact | null; visible: boolean; onClose: () => void; delivery: Delivery }) {
  const { t } = useApp();
  const { c } = useTheme();
  const tone = useHue("violet");
  const share = async (k: CardContact) => delivery.share([{ uri: await writeCacheFile(vcardOf(k), "contacts", `${fileName(k.name)}.vcf`), name: `${fileName(k.name)}.vcf`, mime: "text/x-vcard" }]);
  /** The sheet has to be gone before another window opens. */
  const after = (fn: (k: CardContact) => Promise<unknown>) => {
    onClose();
    if (contact) setTimeout(() => void fn(contact).catch((e: unknown) => toastError(t, e)), 320);
  };
  const row = (icon: IconName, text: string, key = text) => (
    <View key={key} style={{ flexDirection: "row", gap: 14, alignItems: "center", minHeight: 40 }}>
      <Icon name={icon} size={20} color={c.textTertiary} />
      <Txt v="callout" selectable style={{ flex: 1 }}>
        {text}
      </Txt>
    </View>
  );
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t("rd.ct.add")}
      closeLabel={t("common.close")}
      footer={
        contact ? (
          <Ways>
            <Button kind="secondary" icon="share" title={t("rd.ct.file")} onPress={() => after(share)} style={WAY} />
            {/* No address book on this phone: the file goes wherever there is one. */}
            <Button icon="personAdd" title={t("rd.ct.go")} onPress={() => after(async (k) => (await actOnCode({ kind: "contact", ...k })) || share(k))} style={MAIN_WAY} />
          </Ways>
        ) : undefined
      }
    >
      {contact ? (
        <View style={{ gap: 14 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
            <Surface style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: tone.tint2, alignItems: "center", justifyContent: "center" }}>
              <Txt v="headline" color={tone.text}>
                {Array.from(contact.name)[0]?.toUpperCase() ?? ""}
              </Txt>
            </Surface>
            <View style={{ flex: 1, gap: 2 }}>
              <Txt v="headline" selectable>
                {contact.name}
              </Txt>
              {contact.title || contact.company ? (
                <Txt v="footnote" color={c.textSecondary}>
                  {[contact.title, contact.company !== contact.name ? contact.company : ""].filter(Boolean).join(" · ")}
                </Txt>
              ) : null}
            </View>
          </View>
          <View>
            {contact.phones.map((p) => row(contact.mobiles.includes(p) ? "device" : "phone", contact.printed[p] ?? p.replace(",", " #")))}
            {contact.emails.map((m) => row("mail", m))}
            {contact.address ? row("location", contact.address) : null}
            {contact.url ? row("link", contact.url.replace(/^https?:\/\//, "")) : null}
            {contact.note ? row("note", contact.note) : null}
          </View>
        </View>
      ) : (
        <Txt v="callout" color={c.textSecondary}>
          {t("rd.ct.none")}
        </Txt>
      )}
    </Sheet>
  );
}
