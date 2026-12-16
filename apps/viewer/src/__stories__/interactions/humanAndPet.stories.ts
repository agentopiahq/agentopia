import { HUMAN_AND_PET, interaction } from '../lib/interactions';

export default {
  title: 'Interactions/Human and pet',
};

export const YouPatTheCat = { name: 'You pat the cat', ...interaction(HUMAN_AND_PET[0]) };
export const YouPatTheDog = { name: 'You pat the dog', ...interaction(HUMAN_AND_PET[1]) };
export const YouPlayWithTheCat = {
  name: 'You play with the cat',
  ...interaction(HUMAN_AND_PET[2]),
};
export const YouPlayFetch = {
  name: 'You play fetch with the dog',
  ...interaction(HUMAN_AND_PET[3]),
};
