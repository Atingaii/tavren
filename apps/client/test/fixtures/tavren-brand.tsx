import { mount, signal, Text, UrlScheme, View, windowSize } from "nsh";
import {
  Palette,
  palette,
  Screen,
  TavrenMark,
  TavrenWordmark,
} from "../../src/components";
import { Connection } from "../../src/pages/connection";
import { AddMachine } from "../../src/pages/settings/machines/add-machine";
import { Settings } from "../../src/pages/settings/settings";
import { createHost, Host } from "../../src/services/host";

function Fixture() {
  const initialMode = (UrlScheme.url()?.split("/").at(-1) ?? "connection") as
    | "connection"
    | "ssh"
    | "models"
    | "brand";
  const dark = signal(false);
  const host = createHost();
  host.state.update((prev) => ({
    ...prev,
    status: "open",
    ops: ["machines.enroll", "machines.install", "llm.refresh"],
    targets: {
      llm: {
        version: 1,
        revisions: {},
        sections: {
          accounts: { ready: true, connections: [], connectors: [] },
          quota: [],
          models: [],
        },
      },
      providers: {
        version: 1,
        revisions: {},
        sections: { config: { revision: "r1", providers: [] } },
      },
      machines: {
        version: 1,
        revisions: {},
        sections: { list: [], installs: [] },
      },
    },
  }));
  const width = () => windowSize().width;
  const layout = () =>
    width() < 600 ? "phone" : width() < 1200 ? "tablet" : "desktop";
  const noop = () => {};

  return (
    <Palette.Provider value={() => palette(dark() ? "dark" : "light")}>
      <Screen.Provider value={layout}>
        <Host.Provider value={host}>
          <View style={{ flex: 1 }}>
            <If when={initialMode === "connection"}>
              <Connection
                initial={{
                  origin: "http://127.0.0.1:8787",
                  token: "pair-token-explicit",
                }}
                layout={layout()}
                resuming={false}
                onConnect={noop}
              />
            </If>
            <If when={initialMode === "ssh"}>
              <AddMachine phone={layout() === "phone"} onClose={noop} />
            </If>
            <If when={initialMode === "models"}>
              <Settings
                initial="Model services"
                layout={layout()}
                theme={dark() ? "dark" : "light"}
                paletteId="default"
                flavor="mocha"
                chatWidth="standard"
                chatRail
                onTheme={noop}
                onPalette={noop}
                onFlavor={noop}
                onChatWidth={noop}
                onChatRail={noop}
                onFonts={noop}
                onConnect={noop}
                onTask={noop}
                onClose={noop}
              />
            </If>
            <If when={initialMode === "brand"}>
              <View
                testID="tavren-brand-showcase"
                style={{ padding: 24, gap: 16 }}
              >
                <View
                  role="button"
                  accessibilityLabel="toggle-dark"
                  onPress={() => dark.set(!dark())}
                  style={{ height: 32, paddingHorizontal: 12 }}
                >
                  <Text>{dark() ? "dark" : "light"}</Text>
                </View>
                <TavrenMark size={16} />
                <TavrenMark size={32} />
                <TavrenWordmark size="lg" testID="tavren-wordmark-lg" />
              </View>
            </If>
          </View>
        </Host.Provider>
      </Screen.Provider>
    </Palette.Provider>
  );
}

mount(Fixture);
