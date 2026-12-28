const {app,BrowserWindow}=require('electron');
app.whenReady().then(()=>{const w=new BrowserWindow({width:1400,height:900,autoHideMenuBar:true});w.loadURL('https://no3manovic100-ai.github.io/software-store/pos/');});
app.on('window-all-closed',()=>app.quit());
