import { artifactsMessages } from "./artifacts";
import { chatMessages } from "./chat";
import { commonMessages } from "./common";
import { connectionMessages } from "./connection";
import { conversationsMessages } from "./conversations";
import { knowledgeMessages } from "./knowledge";
import { machinesMessages } from "./machines";
import { modelSourcesMessages } from "./model-sources";
import { onboardingMessages } from "./onboarding";
import { pluginsMessages } from "./plugins";
import { requirementsMessages } from "./requirements";
import { routinesMessages } from "./routines";
import { runnerMessages } from "./runner";
import { settingsMessages } from "./settings";
import { skillsMessages } from "./skills";
import { tasksMessages } from "./tasks";
import { updatesMessages } from "./updates";
import { usageMessages } from "./usage";

export const clientMessages = {
  ...artifactsMessages,
  ...chatMessages,
  ...commonMessages,
  ...connectionMessages,
  ...conversationsMessages,
  ...knowledgeMessages,
  ...machinesMessages,
  ...modelSourcesMessages,
  ...onboardingMessages,
  ...pluginsMessages,
  ...requirementsMessages,
  ...routinesMessages,
  ...runnerMessages,
  ...settingsMessages,
  ...skillsMessages,
  ...tasksMessages,
  ...updatesMessages,
  ...usageMessages,
};
