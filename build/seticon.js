// 给 exe 写入图标和版本信息（纯 JS，不需要 wine）
// 用法：node seticon.js <exe> <ico> <node_modules> <版本号> [产品名] [文件说明]
const fs = require('fs');
const ResEdit = require(process.argv[4] + '/resedit');
const [exePath, icoPath, , version, product = 'DM', desc = 'Download Manager（DM）下载管理器'] = process.argv.slice(2);
const [ma, mi, pa] = version.split('.').map(Number);
const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(exe);
const ico = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
const gid = groups.length ? groups[0].id : 1;
const lang = groups.length ? groups[0].lang : 1033;
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, gid, lang, ico.icons.map((i) => i.data));
const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] || ResEdit.Resource.VersionInfo.createEmpty();
vi.setFileVersion(ma, mi, pa, 0); vi.setProductVersion(ma, mi, pa, 0);
vi.setStringValues({ lang: 2052, codepage: 1200 }, {
  FileDescription: desc, ProductName: product, CompanyName: 'serven918',
  OriginalFilename: product + '.exe', InternalName: product, LegalCopyright: 'MIT License',
  FileVersion: version, ProductVersion: version,
});
vi.outputToResourceEntries(res.entries);
res.outputResource(exe);
fs.writeFileSync(exePath, Buffer.from(exe.generate()));
console.log('icon groups:', groups.length, 'ok');
