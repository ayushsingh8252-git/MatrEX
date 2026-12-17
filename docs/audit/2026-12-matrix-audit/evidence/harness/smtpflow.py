import sys,hashlib,concurrent.futures as cf; exec(open(sys.argv[1]+'/smtpstack.py').read())
def pdf(t):
    objs=[b'<</Type/Catalog/Pages 2 0 R>>',b'<</Type/Pages/Kids[3 0 R]/Count 1>>',b'<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>']
    c=f'BT /F1 14 Tf 60 780 Td ({t}) Tj ET'.encode(); objs+=[b'<</Length %d>>stream\n'%len(c)+c+b'\nendstream',b'<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
    o=b'%PDF-1.4\n'; off=[]
    for i,b in enumerate(objs,1): off.append(len(o)); o+=b'%d 0 obj'%i+b+b'endobj\n'
    x=len(o); return o+b'xref\n0 6\n0000000000 65535 f \n'+b''.join(b'%010d 00000 n \n'%a for a in off)+b'trailer<</Size 6/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF'%x
def up(b,n='Audit_Test_CV.pdf'):
    bd='x'+uuid.uuid4().hex; raw=(f'--{bd}\r\nContent-Disposition: form-data; name="file"; filename="{n}"\r\nContent-Type: application/pdf\r\n\r\n').encode()+b+f'\r\n--{bd}--\r\n'.encode()
    return call('POST','/api/me/resume',h={'content-type':'multipart/form-data; boundary='+bd},raw=raw)
T=str(int(time.time()))
psql(f"INSERT INTO companies (id,name,initials,tint,website,career_page_status,industry,presence,headquarters,description,verified_on,city,apply_email) VALUES ('audit-{T}','MATRIX Audit (own mailbox)','MA','#64748b','https://example.com','not_verified','Software','Office','Vadodara','Audit',current_date,'Vadodara','{u}')")
def job(n): psql(f"INSERT INTO jobs (id,company_id,title,category,job_type,work_mode,location,experience_min,experience_max,summary,source_url,posted_at,first_discovered_at,last_checked_at,status,verification) VALUES ('audit-{T}-{n}','audit-{T}','Audit Test Role {n}','Engineering','Full-time','On-site','Vadodara',0,5,'Build React apps.','https://example.com/job/{n}',now(),now(),now(),'open','live')"); return f'audit-{T}-{n}'
print('signup',call('POST','/api/auth/signup',{'fullName':'MATRIX Audit Test','email':f'audit-{T}@example.com','password':'correct horse battery'})[0])
p=call('GET','/api/me/profile')[1]; print('profile',call('PUT','/api/me/profile',{**p,'contactEmail':u,'phone':'+91 90000 00000','currentLocation':'Vadodara','currentRole':'Developer','totalExperienceYears':2,'skills':['React']})[0])
for k,v in [('notice_period','30 days'),('current_ctc_lpa','6'),('work_authorization','Indian citizen'),('willing_to_relocate','Yes')]: call('PUT',f'/api/me/answers/{k}',{'answer':v})
A1=pdf('MATRIX audit resume A'); print('resume',up(A1)[0])
def start(j):
    a=call('POST','/api/me/applications',{'jobId':j})[1]; r=call('POST',f"/api/me/applications/{a['id']}/agent")[1]
    for _ in range(40):
        r=call('GET',f"/api/me/agent/runs/{r['id']}")[1]
        if r['status'] in('awaiting_approval','needs_input','failed'): break
        time.sleep(.5)
    return a,r
a,r=start(job(1)); R_=f"/api/me/agent/runs/{r['id']}"
print('prepared',r['channel'],r['status'],r.get('state'),r.get('submissionState'))
print('send before approval',call('POST',R_+'/send')[0])
print('approve',call('POST',R_+'/approve',{})[0]); r=call('GET',R_)[1]; print('approved',r['status'],r.get('state'),r.get('submissionState'))
t=time.time()
with cf.ThreadPoolExecutor(3) as ex: res=list(ex.map(lambda _:call('POST',R_+'/send'),range(3)))
print('3 concurrent sends',[x[0] for x in res],f'{time.time()-t:.1f}s')
r=call('GET',R_)[1]; print('after',r['status'],'state='+str(r.get('state')),'submissionState='+str(r.get('submissionState')))
s=r.get('submission') or {}; print('resume hash matches uploaded:',(s.get('resume') or {}).get('sha256')==hashlib.sha256(A1).hexdigest(),'| evidence kind',(s.get('evidence') or {}).get('kind'))
print('resend',call('POST',R_+'/send')[0]); print('submissions',psql("select method,status,count(*) from submissions group by 1,2")); print('application status',psql("select status from applications"))
print('subject',red(r['draft'].get('subject'))); print('body',red(r['draft'].get('body'))[:900])
a,r=start(job(2)); R_=f"/api/me/agent/runs/{r['id']}"; call('POST',R_+'/approve',{}); up(pdf('MATRIX audit resume B changed')); x=call('POST',R_+'/send'); print('resume changed after approval -> send',x[0],red(x[1])[:160])
print('emails really sent in this flow:',psql("select count(*) from submissions where status<>'failed'"))
