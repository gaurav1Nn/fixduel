import {useEffect,useId,useRef,useState} from 'react';
import {Mic,Square} from 'lucide-react';
import {formatVoiceDraft,readTranscript,type SpeechSegments} from './voice-draft';
import styles from './voice-input.module.css';

interface Props {
  disabled?:boolean;
  onUse:(text:string)=>void;
}

interface Recognizer {
  lang:string;
  continuous:boolean;
  interimResults:boolean;
  onresult:(event:{results:SpeechSegments})=>void;
  onerror:(event:{error:string})=>void;
  onend:()=>void;
  start:()=>void;
  stop:()=>void;
  abort:()=>void;
}

type Provider = new()=>Recognizer;
function speechProvider(){
  const browser=window as Window & {SpeechRecognition?:Provider;webkitSpeechRecognition?:Provider};
  return browser.SpeechRecognition??browser.webkitSpeechRecognition;
}

function errorMessage(code:string){
  if(code==='not-allowed'||code==='service-not-allowed')return 'Microphone access was denied. Check browser permissions or type your report.';
  if(code==='audio-capture')return 'The microphone is unavailable. Choose another input or type your report.';
  if(code==='no-speech')return 'No confirmed speech was detected. Try again or type your report.';
  if(code==='network')return 'Speech recognition lost its connection. Try again or type your report.';
  return 'Speech recognition could not finish. Try again or type your report.';
}

type Session = {stop:()=>void;cancel:()=>void};
type Stage = 'ready'|'listening'|'finishing'|'review';

export function VoiceInput({disabled,onUse}:Props) {
  const id=useId();
  const [expanded,setExpanded]=useState(false);
  const [supported,setSupported]=useState(false);
  const [stage,setStage]=useState<Stage>('ready');
  const [draft,setDraft]=useState('');
  const [partial,setPartial]=useState('');
  const [error,setError]=useState('');
  const current=useRef<Session|null>(null);

  function reset(){
    current.current?.cancel();
    setStage('ready');
    setDraft('');
    setPartial('');
    setError('');
  }

  useEffect(()=>{
    setSupported(typeof speechProvider()==='function');
    const hide=()=>{if(document.hidden&&current.current)reset();};
    document.addEventListener('visibilitychange',hide);
    return ()=>{
      document.removeEventListener('visibilitychange',hide);
      current.current?.cancel();
    };
  },[]);
  useEffect(()=>{if(disabled)reset();},[disabled]);

  function start(){
    const Provider=speechProvider();
    if(!Provider||disabled||current.current)return;
    reset();
    let recognition:Recognizer;
    try{recognition=new Provider();}
    catch{setError(errorMessage('unavailable'));return;}
    let confirmed='';
    let timeout:ReturnType<typeof setTimeout>;
    // A provider may dispatch queued results and end events even after abort().
    // Clear ownership first so an old session can never replace a newer draft.
    function detach(){
      if(current.current!==session)return false;
      current.current=null;
      clearTimeout(timeout);
      return true;
    }
    function fail(code:string){
      if(current.current!==session)return;
      reset();
      setError(errorMessage(code));
    }
    const session:Session={
      stop(){
        if(current.current!==session)return;
        clearTimeout(timeout);
        setStage('finishing');
        timeout=setTimeout(()=>fail('timeout'),5000);
        try{recognition.stop();}catch{fail('stop');}
      },
      cancel(){
        if(detach()){
          try{recognition.abort();}catch{/* The browser may have already ended the session. */}
        }
      },
    };
    current.current=session;
    recognition.lang='en-US';
    recognition.continuous=true;
    recognition.interimResults=true;
    recognition.onresult=event=>{
      if(current.current!==session)return;
      const words=readTranscript(event.results);
      confirmed=words.confirmed;
      setDraft(confirmed);
      setPartial(words.partial);
    };
    recognition.onerror=event=>fail(event.error);
    recognition.onend=()=>{
      if(!detach())return;
      setPartial('');
      setStage(confirmed?'review':'ready');
      if(!confirmed)setError(errorMessage('no-speech'));
    };
    setStage('listening');
    timeout=setTimeout(session.stop,45000);
    try{recognition.start();}catch{fail('start');}
  }

  const formatted=stage==='review'?formatVoiceDraft(draft):draft;
  const valid=!!draft.trim()&&draft.length<=5000;
  return <div className={styles.voice}>
    <button type="button" className="link" aria-expanded={expanded} aria-controls={id} disabled={disabled}
      onClick={()=>{reset();setExpanded(!expanded);}}>
      <Mic size={16} aria-hidden/>Dictate a report
    </button>
    <div id={id} hidden={!expanded} className={styles.panel}>
      {!supported?<p>Voice entry is unavailable in this browser. You can type your report instead.</p>:<>
        {stage==='ready'&&<>
          <p>Your browser may send audio to its speech provider. Avoid private details. Speak in English for up to 45 seconds.</p>
          {error&&<p className="problem" role="alert">{error}</p>}
          <button type="button" disabled={disabled} className="button small" onClick={start}>Start listening</button>
        </>}
        {(stage==='listening'||stage==='finishing')&&<>
          <p role="status">{stage==='listening'?'Listening for your report…':'Finishing transcription…'}</p>
          <p className={styles.live}>{draft} <span>{partial}</span></p>
          <div className={styles.actions}>
            <button type="button" className="button small" disabled={stage==='finishing'} onClick={()=>current.current?.stop()}>
              <Square size={13} fill="currentColor" aria-hidden/>Stop listening
            </button>
            <button type="button" className="link" onClick={reset}>Cancel dictation</button>
          </div>
        </>}
        {stage==='review'&&<>
          <label>Review transcript
            <textarea rows={3} value={draft} disabled={disabled} onChange={event=>setDraft(event.target.value)}/>
          </label>
          {draft.length>5000?<p role="alert" className="problem">Shorten the transcript to 5,000 characters.</p>
            :<p>Check the words and numbers. Using the transcript replaces the report. You still review the rules before execution.</p>}
          <div className={styles.actions}>
            <button type="button" className="button small" disabled={disabled||!valid}
              onClick={()=>{onUse(draft.trim());reset();setExpanded(false);}}>Use transcript</button>
            {formatted!==draft&&<button type="button" className="link" disabled={disabled}
              onClick={()=>setDraft(formatted)}>Format numbers</button>}
            <button type="button" className="link" onClick={reset}>Discard</button>
          </div>
        </>}
      </>}
    </div>
  </div>;
}
