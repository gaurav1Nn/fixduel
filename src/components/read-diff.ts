export type DiffLine = { kind: 'hunk' | 'added' | 'removed' | ''; text: string; before?: number; after?: number };
export type DiffFile = { path: string; lines: DiffLine[] };

function sourcePath(header:string){
  let path=header.split('\t')[0];
  if(path.startsWith('"')&&path.endsWith('"')){
    try{
      // Git quotes non-ASCII UTF-8 bytes with C-style octal escapes.
      const json=path.replace(/(?:\\[0-7]{3})+/g,sequence=>{
        const bytes=Uint8Array.from(sequence.match(/\\[0-7]{3}/g)!,value=>parseInt(value.slice(1),8));
        return JSON.stringify(new TextDecoder('utf-8',{fatal:true}).decode(bytes)).slice(1,-1);
      });
      path=JSON.parse(json);
    }catch{/* Preserve an unrecognized header rather than hiding the file. */}
  }
  return path.replace(/^(a|baseline)\//,'');
}

/**
 * Reads a unified diff into files, with the line numbers each side really has.
 * A hunk says how many lines it holds, and those are always shown as code:
 * a removed "-- comment" looks just like a "---" header, and a reviewer must
 * never lose a line to that.
 */
export function readDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let current: DiffFile | undefined;
  let named = false;
  let before = 0, after = 0, beforeLeft = 0, afterLeft = 0;
  const open = (path: string) => { current = { path, lines: [] }; files.push(current); };
  const source = text.split('\n');
  if (source[source.length - 1] === '') source.pop();

  source.forEach((line, i) => {
    const inHunk = beforeLeft > 0 || afterLeft > 0;
    if (!inHunk) {
      if (line.startsWith('diff --git ') || /^index [a-f0-9]+\.\.[a-f0-9]+(?: \d+)?$/.test(line)) return;
      if (line.startsWith('Index: ')) { open(line.slice(7).trim()); named = true; return; }
      if (/^={3,}$/.test(line)) return;
      if (line.startsWith('--- ') && source[i + 1]?.startsWith('+++ ')) {
        if (!named) open(sourcePath(line.slice(4)));
        named = false;
        return;
      }
      if (line.startsWith('+++ ') && source[i - 1]?.startsWith('--- ')) return;
    }
    if (!current) open('');
    const lines = current!.lines;
    const hunk = !inHunk && /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      before = +hunk[1]; beforeLeft = +(hunk[2] ?? 1);
      after = +hunk[3]; afterLeft = +(hunk[4] ?? 1);
      lines.push({ kind: 'hunk', text: line });
    } else if (line.startsWith('+')) {
      lines.push(inHunk ? { kind: 'added', text: line, after } : { kind: 'added', text: line });
      after++; afterLeft--;
    } else if (line.startsWith('-')) {
      lines.push(inHunk ? { kind: 'removed', text: line, before } : { kind: 'removed', text: line });
      before++; beforeLeft--;
    } else if (inHunk && !line.startsWith('\\')) {
      lines.push({ kind: '', text: line, before, after });
      before++; after++; beforeLeft--; afterLeft--;
    } else {
      lines.push({ kind: '', text: line });
    }
  });
  return files;
}
