const ok  = (res, code, msg, data) => res.status(code).json({ success:true,  message:msg, ...(data !== undefined && { data }) })
const err = (res, code, msg)       => res.status(code).json({ success:false, message:msg })
module.exports = { ok, err }
