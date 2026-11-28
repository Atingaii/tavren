import type { Page } from "../../src/navigation/routes";
import { mount, signal, Storage, Text, View } from "nsh";
import { grow, Screen } from "../../src/components";
import { PhoneNavigation } from "../../src/navigation/phone-tabs";
import { WorkspaceSkeleton } from "../../src/pages/connection/workspace-skeleton";
import { createHost, Host } from "../../src/services/host";

function Fixture(props: { mode: string }) {
  const host = createHost();
  const page = signal<Page>("captain");
  return (
    <Screen.Provider value={() => "phone"}>
      <Host.Provider value={host}>
        <View style={{ flex: 1 }}>
          <If
            when={props.mode === "nav"}
            else={<WorkspaceSkeleton layout="phone" />}
          >
            <View style={grow}>
              <Text>{`page:${page()}`}</Text>
            </View>
            <PhoneNavigation
              page={page()}
              onNavigate={(next) => page.set(next)}
            />
          </If>
        </View>
      </Host.Provider>
    </Screen.Provider>
  );
}

void Storage.getItem("mode").then((mode) =>
  mount(() => <Fixture mode={mode ?? "skeleton"} />),
);
