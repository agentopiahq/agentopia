import { AGENT_AND_AGENT, interaction } from '../lib/interactions';

export default {
  title: 'Interactions/Agent and agent',
};

export const AChatBetweenTwo = { name: 'A chat between two', ...interaction(AGENT_AND_AGENT[0]) };
export const ALeadBriefsAHelper = {
  name: 'A lead briefs a helper',
  ...interaction(AGENT_AND_AGENT[1]),
};
export const AHelperReportsBack = {
  name: 'A helper reports back',
  ...interaction(AGENT_AND_AGENT[2]),
};
