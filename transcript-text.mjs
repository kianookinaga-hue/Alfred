// Recognizer metadata is not spoken language. Strip only known non-speech
// markers, including Whisper's BLANK_AUDIO. Keep real words and short replies.
const eventName="(?:blank[ _-]+audio|no[ _-]+speech|no[ _-]+audio|nospeech|silence|inaudible|unintelligible|background[ _-]+noise|noise|music|applause)";
const bracketed=new RegExp("\\[\\s*"+eventName+"\\s*\\]|\\(\\s*"+eventName+"\\s*\\)|<\\|\\s*"+eventName+"\\s*\\|>","gi");
const bare=/^(?:blank_audio|no_speech|no_audio|nospeech)[.!?]*$/i;
export function recognizedSpeech(value){
 if(typeof value!=="string")return "";
 const original=value.trim();
 if(!original||bare.test(original))return "";
 const stripped=original.replace(bracketed," ");
 if(!/\p{L}|\p{N}/u.test(stripped))return "";
 if(stripped===original)return original;
 return stripped.replace(/[ \t]{2,}/g," ").replace(/[ \t]+([,.!?;:])/g,"$1").trim();
}
