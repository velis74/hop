import { ExecuteAction, ValidationError, Validators } from '@dynamicforms/vue-forms';
import { Action } from '@dynamicforms/vuetify-inputs';

/** A button of a dialog's action row: text, or the filled default action when `confirm`. */
export function dialogAction(
  name: string,
  label: () => string,
  run: () => void | Promise<void>,
  confirm = false,
): Action {
  const action = new Action({
    value: { name, label, showLabel: true, renderAs: confirm ? undefined : 'text', defaultConfirm: confirm },
  });
  action.registerAction(
    new ExecuteAction(async (self, supr, ...params) => {
      await run();
      return supr(self, ...params);
    }),
  );
  return action;
}

/** Rejects a text longer than `max` once its leading and trailing spaces are removed, as it is stored. */
export function trimmedMaxLength(max: number): Validators.Validator<string> {
  return new Validators.Validator<string>((value) =>
    typeof value === 'string' && value.trim().length > max
      ? [
          new ValidationError(
            'vue-forms.max_length',
            { maxLength: max },
            'Length must be less than or equal to {maxLength}',
          ),
        ]
      : null,
  );
}

/** Rejects a text that is empty once trimmed (`vue-forms.required`); `when` limits the rule to some states. */
export function trimmedRequired(when: () => boolean = () => true): Validators.Validator<string | null> {
  return new Validators.Validator<string | null>((value) =>
    when() && !(value ?? '').trim() ? [new ValidationError('vue-forms.required', {}, 'This field is required.')] : null,
  );
}

/**
 * An error of the journey pages: `text` is shown as it is (the translated text), `code` names the rule. The `errors`
 * group of the messages has no entry for these codes.
 */
export function journeyError(code: string, text: string): ValidationError {
  return new ValidationError(`hopwatch.${code}`, {}, text);
}

const AMOUNT = /^\d+(?:[.,]\d{1,2})?$/u;

/** Whether `text` is an amount of 0 or more with at most two decimals, a decimal point or comma (D item 50). */
export function isAmount(text: string): boolean {
  return AMOUNT.test(text.trim());
}

/** A stored price: a decimal point and two decimals ("12.40"); null for an empty text. */
export function normaliseAmount(text: string | null): string | null {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return null;
  return Number(trimmed.replace(',', '.')).toFixed(2);
}
