"""Vendored from job-hunt-cloud/tools/docmeta.py. Change: the author is a parameter (the client), not a fixed name.
Strips generator traces from a .docx: author/comments set by python-docx, the 2013 template dates and the template thumbnail."""
import datetime, re, shutil, tempfile, zipfile
import docx


def clean(path, author, title="Resume"):
    d = docx.Document(path)
    cp = d.core_properties
    now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)
    cp.author = author
    cp.last_modified_by = author
    cp.comments = ""
    cp.keywords = ""
    cp.subject = ""
    cp.category = ""
    cp.title = f"{title} - {author}"
    cp.created = now
    cp.modified = now
    cp.revision = 1
    d.save(path)
    # drop the template thumbnail and any reference to it
    tmp = tempfile.mktemp(suffix=".docx")
    with zipfile.ZipFile(path) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            if item.filename.startswith("docProps/thumbnail"):
                continue
            data = zin.read(item.filename)
            if item.filename == "_rels/.rels":
                data = re.sub(rb'<Relationship[^>]*thumbnail[^>]*/>', b"", data)
            elif item.filename == "[Content_Types].xml":
                data = re.sub(rb'<Override[^>]*thumbnail[^>]*/>', b"", data)
                data = re.sub(rb'<Default Extension="jpeg"[^>]*/>', b"", data) if b"media/" not in data else data
            elif item.filename == "docProps/app.xml":
                data = re.sub(rb"<Application>[^<]*</Application>", b"<Application>Microsoft Office Word</Application>", data)
                data = re.sub(rb"<Company>[^<]*</Company>", b"", data)
            zout.writestr(item, data)
    shutil.move(tmp, path)
    return path
