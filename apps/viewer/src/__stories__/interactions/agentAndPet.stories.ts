import { AGENT_AND_PET, interaction } from '../lib/interactions';

export default {
  title: 'Interactions/Agent and pet',
};

export const AgentPatsTheCat = {
  name: 'Pats the cat in passing',
  ...interaction(AGENT_AND_PET[0]),
};
export const AgentPatsTheDog = {
  name: 'Pats the dog in passing',
  ...interaction(AGENT_AND_PET[1]),
};
export const AgentPlaysWithTheCat = {
  name: 'Plays with the cat',
  ...interaction(AGENT_AND_PET[2]),
};
export const AgentPlaysFetch = {
  name: 'Plays fetch with the dog',
  ...interaction(AGENT_AND_PET[3]),
};
export const TheCatComesToSit = {
  name: 'The cat comes to sit by them',
  ...interaction(AGENT_AND_PET[4]),
};
export const TheDogComesToSayHello = {
  name: 'The dog comes to say hello',
  ...interaction(AGENT_AND_PET[5]),
};
