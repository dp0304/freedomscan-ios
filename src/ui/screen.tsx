/**
 * Screens with a large light title: documents, me, all functions. The way back and the actions stand in the bar above it;
 * once the title has scrolled away, its name stands in the bar, too. Everything deeper in the app has a `NavBar`.
 */
import { useRef, type ReactElement, type ReactNode } from "react";
import { Animated, StyleSheet, View, type ListRenderItem } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "../state/app.tsx";
import { useColumn } from "./column.tsx";
import { Canvas } from "./ground.tsx";
import type { IconName } from "./icons.tsx";
import { IconButton, Txt } from "./kit.tsx";
import { goBack } from "./nav-bar.tsx";
import { barHeight, isCjkText, lightWeight, pageInset, textStyle, useTheme } from "./theme.ts";

/** The one line that says where somebody is: large and light. It grows with the type of the phone only as far as it stays a line. */
export function BigTitle({ children }: { children: string }) {
  return (
    <Txt v="display" header maxScale={1.25} style={{ fontSize: 40, lineHeight: isCjkText() ? 52 : 47, fontWeight: lightWeight() }}>
      {children}
    </Txt>
  );
}

/** Above the content: the way back and the actions always, the name and a ground once the page scrolled. */
function TopBar({ title, actions, y, icon, onBack }: { title: string; actions?: ReactNode; y: Animated.Value; icon: IconName; onBack: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const fill = y.interpolate({ inputRange: [34, 62], outputRange: [0, 1], extrapolate: "clamp" });
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top + barHeight }}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: c.bgTop, opacity: fill }]} />
      <View pointerEvents="box-none" style={{ marginTop: insets.top, height: barHeight, flexDirection: "row", alignItems: "center", paddingLeft: 8 + side, paddingRight: pageInset + side - 8, gap: 6 }}>
        <IconButton icon={icon} label={t(icon === "close" ? "common.close" : "common.back")} onPress={onBack} color={c.text} size={44} />
        <Animated.Text numberOfLines={1} maxFontSizeMultiplier={1.3} accessibilityElementsHidden importantForAccessibility="no" style={[textStyle("headline"), { color: c.text, opacity: fill, flex: 1 }]}>
          {title}
        </Animated.Text>
        {actions ? <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>{actions}</View> : null}
      </View>
    </View>
  );
}

const onScrollOf = (y: Animated.Value) => Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: true });

interface Common {
  title: string;
  /** Icon buttons on the right of the bar. */
  actions?: ReactNode;
  icon?: IconName;
  /** In place of leaving the screen. */
  onBack?: () => void;
  /** Room at the end, for what floats there. */
  bottom?: number;
}

export function TitleScreen({ title, actions, icon = "back", onBack = goBack, children, gap = 28, bottom = 40 }: Common & { children: ReactNode; gap?: number }) {
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const y = useRef(new Animated.Value(0)).current;
  return (
    <Canvas>
      <Animated.ScrollView
        onScroll={onScrollOf(y)}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: insets.top + barHeight, paddingHorizontal: pageInset + side, paddingBottom: insets.bottom + bottom, gap }}
      >
        <View style={{ marginBottom: -gap + 18 }}>
          <BigTitle>{title}</BigTitle>
        </View>
        {children}
      </Animated.ScrollView>
      <TopBar title={title} actions={actions} y={y} icon={icon} onBack={onBack} />
    </Canvas>
  );
}

/** The same with a long list: rows are drawn as they come into view. */
export function TitleList<T>({
  title,
  actions,
  icon = "back",
  onBack = goBack,
  header,
  footer,
  empty,
  data,
  renderItem,
  keyExtractor,
  extraData,
  columns = 1,
  gap = 14,
  bottom = 40,
}: Common & {
  header?: ReactElement;
  footer?: ReactElement | null;
  empty?: ReactElement | null;
  data: readonly T[];
  renderItem: ListRenderItem<T>;
  keyExtractor: (item: T) => string;
  extraData?: unknown;
  /** Cells side by side, `gap` apart, between the margins; a single column pads its rows itself. */
  columns?: number;
  gap?: number;
}) {
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const y = useRef(new Animated.Value(0)).current;
  return (
    <Canvas>
      <Animated.FlatList
        key={columns}
        data={data as never}
        renderItem={renderItem as never}
        keyExtractor={keyExtractor as never}
        extraData={extraData}
        numColumns={columns}
        columnWrapperStyle={columns > 1 ? { paddingHorizontal: pageInset, gap } : undefined}
        initialNumToRender={10}
        windowSize={9}
        onScroll={onScrollOf(y)}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: insets.top + barHeight, paddingBottom: insets.bottom + bottom, paddingHorizontal: side }}
        ListHeaderComponent={
          <View>
            <View style={{ paddingHorizontal: pageInset, marginBottom: 14 }}>
              <BigTitle>{title}</BigTitle>
            </View>
            {header}
          </View>
        }
        ListFooterComponent={footer ?? undefined}
        ListEmptyComponent={empty ?? undefined}
      />
      <TopBar title={title} actions={actions} y={y} icon={icon} onBack={onBack} />
    </Canvas>
  );
}
