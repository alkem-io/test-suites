 
import { UniqueIDGenerator, type GraphqlActor } from '@alkemio/tests-lib';
import {
  createFormPost,
  submitFormResponse,
  type FormQuestionInit,
  type FormSettingsInit,
  type SeededForm,
} from '../callout/phoenix-posts.helpers';

/**
 * workspace#080 R25 (Poll / Form definitions carried by templates) on Phoenix.
 *
 * PHOENIX GAP: no template can carry a Poll or a Form. A legacy CALLOUT template is a Phoenix POST template and a
 * space template a SPACE template; `createTemplate(kind: POST | SPACE)` answers UNAVAILABLE ("this template kind
 * needs a structural body", internal/app/template_write.go) and there is no capture mutation
 * (createTemplateFromSpace / createTemplateFromContentSpace / updateTemplateFromSpace). What remains runnable are the
 * positive controls on LIVE posts, built with the Phoenix Form helpers below.
 */

export const uniqueTemplateName = (tag: string): string => `r25-${tag}-${UniqueIDGenerator.getID()}`;

/** The R25 fixture Form: four question types, every setting but OPEN off its default. */
export const R25_FORM_QUESTIONS: FormQuestionInit[] = [
  { prompt: 'What is your name?', explanation: 'Your full name', type: 'short_text', required: true },
  { prompt: 'Tell us more', type: 'long_text' },
  { prompt: 'Pick one', type: 'single_choice', options: ['Alpha', 'Beta', 'Gamma'] },
  { prompt: 'Pick several', type: 'multiple_choice', options: ['One', 'Two', 'Three', 'Four'] },
];

export const R25_FORM_SETTINGS: FormSettingsInit = {
  title: 'Intake form',
  description: 'Tell us about your project',
  visibility: 'MEMBERS',
  mode: 'MULTIPLE',
  state: 'OPEN',
  defaultCollapsed: true,
};

/** A live Form post with the R25 definition. */
export const createLiveR25Form = (parent: string, tag: string, actor: GraphqlActor): Promise<SeededForm> =>
  createFormPost(parent, uniqueTemplateName(tag), R25_FORM_QUESTIONS, R25_FORM_SETTINGS, actor);

/** One answer per question: text for text questions, the first option otherwise. */
export const answersFor = (form: SeededForm) =>
  form.questions.map(q =>
    q.options.length ? { questionID: q.id, selectedOptionIDs: [q.options[0].id] } : { questionID: q.id, text: `answer to ${q.prompt}` }
  );

/** Submits the R25 answers; returns the response post id. */
export const submitR25Answers = (form: SeededForm, actor: GraphqlActor) => submitFormResponse(form.id, answersFor(form), actor, 'members');
