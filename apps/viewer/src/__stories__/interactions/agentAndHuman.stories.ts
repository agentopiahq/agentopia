import { AGENT_AND_HUMAN, interaction } from '../lib/interactions';

export default {
  title: 'Interactions/Agent and human',
};

export const YouGiveItAPrompt = {
  name: 'You give it a prompt',
  ...interaction(AGENT_AND_HUMAN[0]),
};
export const ItAsksYes = {
  name: 'It asks to run the tests: yes',
  ...interaction(AGENT_AND_HUMAN[1]),
};
export const ItAsksNo = {
  name: 'It asks to run the tests: no',
  ...interaction(AGENT_AND_HUMAN[2]),
};
