const bom = Buffer.from([0xef,0xbb,0xbf])

// The baseline has already passed readSourceBytes. Replace only the matched
// byte span so BOM, CRLF, whitespace and the final newline remain untouched.
export function replaceUnique(original: Buffer,oldText: string,newText: string) {
  if (!oldText || oldText.includes('\0') || newText.includes('\0')) throw new Error('INVALID_PATCH_TEXT')
  const before=Buffer.from(oldText)
  const after=Buffer.from(newText)
  if (before.toString()!==oldText || after.toString()!==newText) throw new Error('INVALID_PATCH_TEXT')
  if (before.equals(after)) throw new Error('PATCH_NO_CHANGE')
  const start=original.indexOf(before,original.subarray(0,3).equals(bom)?3:0)
  if (start<0) throw new Error('PATCH_NOT_FOUND')
  // Start one byte later to catch overlapping matches such as aa in aaa.
  if (original.indexOf(before,start+1)>=0) throw new Error('PATCH_AMBIGUOUS')
  if (original.length-before.length+after.length>32768) throw new Error('PATCH_TOO_LARGE')
  return Buffer.concat([original.subarray(0,start),after,original.subarray(start+before.length)])
}
