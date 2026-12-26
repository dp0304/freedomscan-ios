/**
 * Tab screens: the large title sits in the same row as the actions, and a compact bar fills in
 * (title, `bg` and a hairline) once it scrolls away. Stack screens use the native header
 * (see app/_layout).
 */
import { useRef, type ReactElement, type ReactNode } from "react";
import { Animated, StyleSheet, View, type ListRenderItem, type ScrollView, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColumn } from "./column.tsx";
import { Txt } from "./kit.tsx";
import { barHeight, isIOS, pageInset, scanButtonRise, textStyle, useTheme } from "./theme.ts";

const TITLE_H = 44;

/** Large title row; it keeps clear of the actions, which are drawn above the scrolling content. */
function LargeTitle({ title, overline, actions }: { title: string; overline?: string; actions: boolean }) {
  const { c } = useTheme();
  return (
    <View>
      <Txt v="largeTitle" header lines={1} style={{ fontSize: 28, lineHeight: TITLE_H, height: TITLE_H, fontWeight: "700", paddingRight: actions ? 132 : 0 }}>
        {title}
      </Txt>
      {overline ? (
        <Txt v="footnote" color={c.textSecondary} lines={1}>
          {overline}
        </Txt>
      ) : null}
    </View>
  );
}

/** Compact bar above the content: actions always, title and background once the page scrolled. */
function CompactBar({ title, actions, y }: { title: string; actions?: ReactNode; y: Animated.Value }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const fill = y.interpolate({ inputRange: [14, 38], outputRange: [0, 1], extrapolate: "clamp" });
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top + barHeight }}>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, opacity: fill, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border }]}
      />
      <View pointerEvents="box-none" style={{ marginTop: insets.top, height: barHeight, flexDirection: "row", alignItems: "center", paddingLeft: pageInset + side, paddingRight: pageInset + side - 8 }}>
        <Animated.Text
          numberOfLines={1}
          accessibilityElementsHidden
          importantForAccessibility="no"
          style={[
            textStyle(isIOS ? "headline" : "title"),
            { color: c.text, opacity: fill, flex: 1, textAlign: isIOS ? "center" : "left", fontWeight: "600" },
            isIOS ? { position: "absolute", left: 80, right: 80 } : null,
          ]}
        >
          {title}
        </Animated.Text>
        {isIOS ? <View style={{ flex: 1 }} /> : null}
        {actions ? <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>{actions}</View> : null}
      </View>
    </View>
  );
}

export function TabScreen({
  title,
  overline,
  actions,
  children,
  gap = 28,
  scrollRef,
  contentStyle,
}: {
  title: string;
  /** Small line under the large title. */
  overline?: string;
  /** Icon buttons in the compact bar (right). */
  actions?: ReactNode;
  children: ReactNode;
  gap?: number;
  scrollRef?: React.RefObject<ScrollView | null>;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const y = useRef(new Animated.Value(0)).current;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Animated.ScrollView
        ref={scrollRef as never}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: true })}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          { paddingTop: insets.top + (barHeight - TITLE_H) / 2, paddingHorizontal: pageInset + side, paddingBottom: scanButtonRise + 40, gap },
          contentStyle,
        ]}
      >
        <View style={{ marginBottom: -gap + 14 }}>
          <LargeTitle title={title} overline={overline} actions={Boolean(actions)} />
        </View>
        {children}
      </Animated.ScrollView>
      <CompactBar title={title} actions={actions} y={y} />
    </View>
  );
}

/** A tab whose content is a long list: same title and bar, rows drawn as they come into view. */
export function TabList<T>({
  title,
  overline,
  actions,
  header,
  empty,
  data,
  renderItem,
  keyExtractor,
  extraData,
  columns = 1,
  gap = 14,
  bottom = scanButtonRise + 40,
}: {
  title: string;
  overline?: string;
  actions?: ReactNode;
  header?: ReactElement;
  empty?: ReactElement | null;
  data: readonly T[];
  renderItem: ListRenderItem<T>;
  keyExtractor: (item: T) => string;
  extraData?: unknown;
  /** Cells side by side, `gap` apart, between the margins; a single column pads its rows itself. */
  columns?: number;
  gap?: number;
  bottom?: number;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const y = useRef(new Animated.Value(0)).current;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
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
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: true })}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: insets.top + (barHeight - TITLE_H) / 2, paddingBottom: bottom, paddingHorizontal: side }}
        ListHeaderComponent={
          <View>
            <View style={{ paddingHorizontal: pageInset, marginBottom: 14 }}>
              <LargeTitle title={title} overline={overline} actions={Boolean(actions)} />
            </View>
            {header}
          </View>
        }
        ListEmptyComponent={empty ?? undefined}
      />
      <CompactBar title={title} actions={actions} y={y} />
    </View>
  );
}
