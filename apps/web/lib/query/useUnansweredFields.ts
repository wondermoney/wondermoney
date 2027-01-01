import { useState } from "react";

import { isAnswerLost } from "@/lib/api/errors";

/**
 * The fields of an edit sheet that were in a save without an answer: nobody knows which value the
 * server holds. The sheet sends them with every save until one is answered, even when they are back
 * at what it opened with. Only for saves that set a value, which are safe to repeat; one that adds
 * something uses `useAdditiveMutation`. The last save wins: it also replaces a change made to the
 * field meanwhile on another device.
 */
export function useUnansweredFields<Field extends string>() {
  const [fields, setFields] = useState<readonly Field[]>([]);

  return {
    has: (field: Field) => fields.includes(field),
    /** Runs a save that sends `sent`. A refusal says nothing about an earlier save, so it clears nothing. */
    watch: async (sent: readonly Field[], save: () => Promise<unknown>) => {
      try {
        await save();
      } catch (error) {
        if (isAnswerLost(error))
          setFields((current) => [...new Set([...current, ...sent])]);
        throw error;
      }
      setFields((current) => current.filter((field) => !sent.includes(field)));
    },
  };
}
