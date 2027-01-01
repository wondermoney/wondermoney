import { useState } from "react";

import { isAnswerLost } from "@/lib/api/errors";

/**
 * What the server may hold of something a form saves, as far as the form knows: what it opened
 * with, then what it saved. A save that ended without an answer may have arrived, so both stay
 * possible. What differs from any of them has to be sent, and only that: a save then puts back
 * nothing that someone else changed since, the same save again is the same request, and a value
 * put back after an unanswered save is sent.
 */
export function useSavedValue<T>(opened: T) {
  const [known, setKnown] = useState<readonly T[]>([opened]);
  return {
    known,
    /** Sends `value` and keeps what that leaves on the server: `value`, or what `stored` reads in the answer. */
    save: async <R>(
      value: T,
      send: () => Promise<R>,
      stored?: (answer: R) => T,
    ): Promise<R> => {
      try {
        const answer = await send();
        setKnown([stored ? stored(answer) : value]);
        return answer;
      } catch (error) {
        if (isAnswerLost(error)) setKnown((before) => [...before, value]);
        throw error;
      }
    },
  };
}
