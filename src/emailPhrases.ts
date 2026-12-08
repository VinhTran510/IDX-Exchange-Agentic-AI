// The exact phrases the email flow reacts to. One definition, shared by the router and the email agent, so they can never
// disagree about what counts as an approval. An approval must be the WHOLE message, with the six-digit code from the draft.
export const APPROVE = /^\s*approve\s+(\d{6})\s*$/i;
export const CANCEL = /^\s*(?:cancel|discard)\s+(?:the\s+|my\s+)?(?:email|draft)\s*$/i;
// "yes" / "send it" are routed to the email agent while a draft is waiting, but they NEVER send: they only remind the user of the phrase.
export const CONFIRM_WORDS = /^\s*(?:send(?: it)?|yes|yep|ok(?:ay)?|go ahead|confirm|approve|do it)\s*[.!]*\s*$/i;
