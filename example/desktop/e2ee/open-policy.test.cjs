const assert = require('node:assert/strict')
const test = require('node:test')
const { opensDirectly } = require('./open-policy.cjs')

test('only common documents and media open directly, whatever the case of the extension', () => {
  for (const name of ['a.pdf', 'B.JPG', 'c.heic', 'd.mov', 'e.m4a', 'f.docx', 'g.xlsx', 'h.pptx', 'i.txt', 'j.pages', '合同.docx'])
    assert.ok(opensDirectly(name), name)
  const runnable = [
    // macOS: bundles, scripts, Terminal settings, Finder/URL locations, installers, disk images, archives.
    'a.app', 'b.command', 'c.terminal', 'd.fileloc', 'e.inetloc', 'f.webloc', 'g.pkg', 'h.mpkg', 'i.dmg', 'j.zip',
    'k.tool', 'l.sh', 'm.scpt', 'n.workflow', 'o.prefPane', 'p.jar', 'q.html', 'r.svg', 's.webarchive', 't.rar', 'u.7z',
    // Windows (Chromium's dangerous download list among them).
    'a.exe', 'b.msi', 'c.bat', 'd.cmd', 'e.ps1', 'f.vbs', 'g.js', 'h.hta', 'i.lnk', 'j.url', 'k.scf', 'l.py', 'm.pyw',
    'n.sct', 'o.website', 'p.msc', 'q.cpl', 'r.appref-ms', 's.settingcontent-ms', 't.library-ms', 'u.xll', 'v.wsc',
    'w.wsh', 'x.ps1xml', 'y.psc1', 'z.msix', 'za.appx', 'zb.iso', 'zc.vhdx', 'zd.reg', 'ze.chm', 'zf.docm', 'zg.xlsm',
    // Legacy Office binaries, which can carry VBA macros.
    'a.doc', 'b.xls', 'c.ppt', 'd.DOC', 'e.pptm',
    // Tricks: no extension, a trailing dot, a document name in front.
    'README', 'invoice.pdf.app', 'photo.jpg.command', 'x.pdf.',
  ]
  for (const name of runnable)
    assert.equal(opensDirectly(name), false, name)
})
