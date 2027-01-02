import express from "express";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { User, Room, Guest, Booking, Task, Feedback, Setting } from "./models.js";

const { MONGO_URI, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, PORT = 5000, TAX_RATE = 0 } = process.env;
if (!JWT_SECRET) throw new Error("Add JWT_SECRET to backend/.env");

const app = express();
app.use(express.json());
const fail = (res, message, code = 400) => res.status(code).json({ message });

const OFF = "Your account has been deactivated. Please contact the administrator.";
const today = () => new Date().toLocaleDateString("en-CA");
const day = (d) => d.toISOString().slice(0, 10);
const endOf = (from, to) => new Date(to === from ? to + "T23:59:59Z" : to);

// { roomId: plain sentence saying when the room is free }
async function availability() {
  const [rooms, bookings] = await Promise.all([Room.find(), Booking.find({ status: { $in: ["reserved", "checked-in"] } }).sort({ from: 1 })]);
  const now = today();
  return Object.fromEntries(rooms.map((r) => {
    const list = bookings.filter((b) => String(b.room) === r.id && (b.status === "checked-in" || day(b.to) >= now));
    let end = "";
    for (const b of list) if (b.status === "checked-in" || day(b.from) <= (end || now)) end = day(b.to) > end ? day(b.to) : end;
    let text = "Available now";
    if (end) text = end < now ? "Check-out overdue" : `Booked until ${end}, free from ${end}`;
    else if (r.status !== "available") text = r.status === "cleaning" ? "Being cleaned" : "Not available (" + r.status + ")";
    else if (list.length) text = `Free now, booked from ${day(list[0].from)}`;
    return [r.id, text];
  }));
}

// 5 wrong passwords locks that email for 15 minutes
const fails = new Map();
app.use(["/api/login", "/api/guest/login"], (req, res, next) => {
  const key = String(req.body?.email || "").toLowerCase();
  let f = fails.get(key);
  if (f && Date.now() > f.until) f = undefined;
  if (f?.count >= 5) return fail(res, "Too many wrong attempts. Please try again in 15 minutes.", 429);
  res.on("finish", () => {
    if (res.statusCode === 401) fails.set(key, { count: (f?.count || 0) + 1, until: Date.now() + 900000 });
    else if (res.statusCode === 200) fails.delete(key);
  });
  next();
});

async function freeRooms(from, to) {
  const start = new Date(from), end = endOf(from, to || from);
  if (!(end > start)) return [];
  const busy = await Booking.distinct("room", { status: { $in: ["reserved", "checked-in"] }, from: { $lt: end }, to: { $gt: start } });
  return Room.find({ _id: { $nin: busy }, status: from <= today() ? "available" : { $ne: "maintenance" } }, "number type price").sort({ number: 1 });
}

app.post("/api/login", async (req, res) => {
  const email = String(req.body.email || "").toLowerCase();
  const user = await User.findOne({ email }).select("+password");
  const password = String(req.body.password || "");
  if (!user || !(await bcrypt.compare(password, user.password))) {
    const g = await Guest.findOne({ accountEmail: email }).select("+password");
    if (g && (await bcrypt.compare(password, g.password))) return res.json(session(g));
    return fail(res, "Wrong email or password", 401);
  }
  if (user.active !== "yes") return fail(res, OFF, 403);
  const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: "8h" });
  res.json({ token, name: user.name, role: user.role });
});

async function reserve(guest, room, from, to) {
  const start = new Date(from), end = endOf(from, to);
  if (!(end > start)) throw new Error("Check-out cannot be before check-in");
  const [g, r] = await Promise.all([Guest.findById(guest), Room.findById(room)]);
  if (!g || !r) throw new Error("Choose a guest and a room");
  if (r.status === "maintenance") throw new Error("This room is under maintenance and cannot be booked");
  if (await Booking.exists({ room, status: { $in: ["reserved", "checked-in"] }, from: { $lt: end }, to: { $gt: start } }))
    throw new Error("This room is already booked for those dates");
  return Booking.create({ guest, room, from: start, to: end, rate: r.price });
}

// guest portal: a guest only ever reads and changes their own records
const session = (g) => ({ token: jwt.sign({ guest: g.id }, JWT_SECRET, { expiresIn: "8h" }), name: g.name, role: "guest" });
app.post("/api/guest/signup", async (req, res) => {
  const { name, phone, email, password, consent } = req.body;
  if (!consent) return fail(res, "Please agree to the data notice");
  if (!email || String(password || "").length < 8) return fail(res, "Enter an email and a password of 8 or more characters");
  const g = await Guest.create({ name, phone, email, accountEmail: email, password, consentAt: new Date() });
  res.status(201).json(session(g));
});
app.post("/api/guest/login", async (req, res) => {
  const g = await Guest.findOne({ accountEmail: String(req.body.email || "").toLowerCase() }).select("+password");
  if (!g || !(await bcrypt.compare(String(req.body.password || ""), g.password)))
    return fail(res, "Wrong email or password", 401);
  res.json(session(g));
});

const mine = express.Router();
mine.use(async (req, res, next) => {
  try {
    const { guest } = jwt.verify((req.headers.authorization || "").slice(7), JWT_SECRET);
    if (guest) req.guest = await Guest.findById(guest);
  } catch {}
  return req.guest ? next() : fail(res, "Please log in again", 401);
});
mine.get("/rooms", async (req, res) => {
  const [rooms, free] = await Promise.all([Room.find({ status: { $ne: "maintenance" } }, "number type price"), availability()]);
  res.json(rooms.map((r) => ({ ...r.toObject(), availability: free[r.id] })));
});
mine.get("/free", async (req, res) => res.json(await freeRooms(req.query.from, req.query.to)));
mine.get("/bookings", async (req, res) =>
  res.json(await Booking.find({ guest: req.guest.id }).populate("room", "number type").sort({ _id: -1 })));
mine.post("/bookings", async (req, res) => {
  const { room, from, to } = req.body;
  if (!(from >= today())) return fail(res, "Check-in cannot be in the past");
  if (from === today() && !(await Room.exists({ _id: room || null, status: "available" })))
    return fail(res, "This room is not ready today. Please choose another room.");
  await reserve(req.guest.id, room, from, to);
  res.status(201).json({});
});
mine.post("/bookings/:id/cancel", async (req, res) => {
  const done = await Booking.findOneAndUpdate({ _id: req.params.id, guest: req.guest.id, status: "reserved" }, { status: "cancelled" });
  return done ? res.json({}) : fail(res, "This reservation cannot be cancelled");
});
mine.get("/requests", async (req, res) => res.json(await Task.find({ guest: req.guest.id }).sort({ _id: -1 })));
mine.post("/requests", async (req, res) => {
  const stay = await Booking.findOne({ guest: req.guest.id, status: "checked-in" }).populate("room");
  if (!stay) return fail(res, "You can send requests after you check in");
  const { type, details } = req.body;
  if (type === "cleaning") return fail(res, "Choose a service");
  await Task.create({ room: stay.room.number, guest: req.guest.id, type, details });
  res.status(201).json({});
});
mine.post("/feedback", async (req, res) => {
  if (!(await Booking.exists({ guest: req.guest.id, status: { $in: ["checked-in", "checked-out"] } })))
    return fail(res, "You can leave feedback after you check in");
  await Feedback.create({ guestName: req.guest.name, rating: req.body.rating, comment: req.body.comment });
  res.status(201).json({});
});
app.use("/api/guest", mine);

// every route below needs a logged in, active staff member
app.use("/api", async (req, res, next) => {
  try {
    const { id } = jwt.verify((req.headers.authorization || "").slice(7), JWT_SECRET);
    if (id) req.user = await User.findById(id);
  } catch {}
  if (req.user && req.user.active !== "yes") return fail(res, OFF, 401);
  return req.user ? next() : fail(res, "Your session has ended. Please log in again.", 401);
});

const allow = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : fail(res, "Access denied. Your role does not have permission for this.", 403);
const front = ["admin", "manager", "receptionist"];
const all = [...front, "housekeeping", "maintenance"];

const assigners = ["manager", "receptionist"];
const isWorker = (u) => u.role === "housekeeping" || u.role === "maintenance";
const label = (u) => `${u.name} (${u.role})`;
async function wrongAssignee(type, name) {
  if (!name) return "";
  const role = { maintenance: "maintenance", cleaning: "housekeeping", "room service": "housekeeping" }[type];
  if (!role) return "This request is handled by reception";
  const staff = await User.find({ role, active: "yes" });
  return staff.some((u) => label(u) === name) ? "" : `Assign this task to ${role} staff`;
}

function crud(path, Model, read, write = read) {
  app.get(`/api/${path}`, allow(...read), async (req, res) => res.json(await Model.find().sort({ _id: -1 })));
  app.post(`/api/${path}`, allow(...write), async (req, res) => {
    const data = { ...req.body };
    if (path === "guests") {
      if (!data.email || !data.password) return fail(res, "Email and password are needed so the guest can log in");
      data.accountEmail = data.email;
    }
    res.status(201).json({ id: (await Model.create(data)).id });
  });
  app.put(`/api/${path}/:id`, allow(...(path === "rooms" || path === "tasks" ? all : write)), async (req, res) => {
    const doc = await Model.findById(req.params.id);
    if (!doc) return fail(res, "Not found", 404);
    let data = { ...req.body };
    const { role } = req.user;
    if (path === "rooms") {
      if (!write.includes(role)) return fail(res, "Access denied. Only admin and manager can edit rooms.", 403);
      if (data.status && data.status !== doc.status && (data.status === "occupied" || doc.status === "occupied"))
        return fail(res, "Occupied status changes only through check-in and check-out");
      if (role !== "admin" && data.price !== undefined && Number(data.price) !== doc.price) return fail(res, "Only the admin can change room prices", 403);
      if (data.type && data.type !== doc.type && !(await roomTypes()).includes(data.type)) return fail(res, "Choose a valid room type");
    }
    if (path === "tasks") {
      if (isWorker(req.user)) {
        if (doc.assignedTo !== label(req.user)) return fail(res, "Access denied. This task is not assigned to you.", 403);
        data = { status: "done" };
      } else if (data.assignedTo !== undefined && data.assignedTo !== (doc.assignedTo || "")) {
        if (!assigners.includes(role)) return fail(res, "Only the manager or receptionist can assign tasks", 403);
        const problem = await wrongAssignee(data.type || doc.type, data.assignedTo);
        if (problem) return fail(res, problem);
      }
    }
    if (!data.password) delete data.password;
    if (path === "guests") {
      delete data.accountEmail;
      if (data.password && !data.email) return fail(res, "Email is needed for guest login");
      if (data.password || doc.accountEmail) data.accountEmail = data.email || doc.accountEmail;
    }
    if (path === "users" && doc.id === req.user.id && (data.role !== "admin" || data.active !== "yes"))
      return fail(res, "You cannot remove your own admin access");
    await doc.set(data).save();
    if (path === "tasks" && doc.type === "cleaning" && doc.status === "done")
      await Room.updateOne({ number: doc.room, status: "cleaning" }, { status: "available" });
    if (path === "tasks" && doc.type === "maintenance" && doc.status === "done")
      await Room.updateOne({ number: doc.room, status: "maintenance" }, { status: "available" });
    res.json({ id: doc.id });
  });
}
// delete rules: history that bills depend on is never removed
function remove(path, Model, roles, blocked) {
  app.delete(`/api/${path}/:id`, allow(...roles), async (req, res) => {
    const reason = blocked && (await blocked(req));
    if (reason) return fail(res, reason);
    await Model.findByIdAndDelete(req.params.id);
    res.json({});
  });
}
remove("users", User, ["admin"], (req) => req.params.id === req.user.id && "You cannot delete your own account");
remove("rooms", Room, ["admin"], async (req) =>
  (await Booking.exists({ room: req.params.id })) && "This room has reservations. Set it to maintenance instead");
remove("guests", Guest, front, async (req) =>
  (await Booking.exists({ guest: req.params.id })) && "This guest has reservations, so the record must be kept");
remove("tasks", Task, front);
remove("feedback", Feedback, ["admin", "manager"]);
remove("bookings", Booking, front, async (req) =>
  !(await Booking.exists({ _id: req.params.id, status: "cancelled" })) && "Only cancelled reservations can be deleted");

crud("users", User, ["admin"]);

app.get("/api/staff", allow(...all), async (req, res) => res.json(await User.find({ active: "yes" }, "name role")));
app.get("/api/availability", allow(...all), async (req, res) => res.json(await availability()));

// same-day registration: new guest, booking and check-in in one step
app.post("/api/walk-in", allow(...front), async (req, res) => {
  const { name, phone, idNumber, email, password, room, to } = req.body;
  if (!email || !password) return fail(res, "Email and password are needed so the guest can log in");
  if (!(to >= today())) return fail(res, "Check-out date cannot be in the past");
  const free = await Room.findOne({ _id: room || null, status: "available" });
  if (!free) return fail(res, "Please choose an available room");
  if (await Booking.exists({ room, status: { $in: ["reserved", "checked-in"] }, to: { $gt: new Date(today()) }, ...{ from: { $lt: endOf(today(), to) } } }))
    return fail(res, "This room is already booked for those dates");
  const guest = await Guest.create({ name, phone, email, accountEmail: email, password, idNumber: idNumber || undefined });
  const booking = await reserve(guest.id, room, today(), to);
  await booking.set({ status: "checked-in" }).save();
  await free.set({ status: "occupied" }).save();
  res.status(201).json({});
});
const settings = async () => (await Setting.findOne()) || Setting.create({ taxRate: Number(TAX_RATE) });
const roomTypes = async () => (await settings()).roomTypes.split(",").map((t) => t.trim()).filter(Boolean);
app.get("/api/settings", allow(...all), async (req, res) => res.json(await settings()));
app.put("/api/settings", allow("admin"), async (req, res) => {
  const { taxRate, roomTypes, policies } = req.body;
  await (await settings()).set({ taxRate, roomTypes, policies }).save();
  res.json({});
});

// room cards: live state plus who is staying (guest names only for front desk roles)
app.get("/api/inventory", allow(...all), async (req, res) => {
  const [rooms, free, active] = await Promise.all([Room.find().sort({ number: 1 }), availability(),
    Booking.find({ status: { $in: ["reserved", "checked-in"] } }).populate("guest", "name")]);
  res.json(rooms.map((r) => {
    const stay = active.find((b) => String(b.room) === r.id && (b.status === "checked-in" || (day(b.from) <= today() && day(b.to) >= today())));
    const state = r.status === "available" && stay?.status === "reserved" ? "reserved" : r.status;
    const show = stay && front.includes(req.user.role);
    return { ...r.toObject(), state, availability: free[r.id], guest: show ? stay.guest?.name : "", until: show ? day(stay.to) : "" };
  }));
});

app.post("/api/rooms", allow("admin", "manager"), async (req, res) => {
  const { number, type, price, status = "available" } = req.body;
  if (!(await roomTypes()).includes(type)) return fail(res, "Choose a valid room type");
  if (status === "occupied") return fail(res, "A new room cannot start as occupied");
  await Room.create({ number, type, price, status });
  res.status(201).json({});
});
crud("rooms", Room, all, ["admin", "manager"]);

app.get("/api/tasks", allow(...all), async (req, res) =>
  res.json(await Task.find(isWorker(req.user) ? { assignedTo: label(req.user) } : {}).sort({ _id: -1 })));
app.post("/api/tasks", allow(...front, "housekeeping"), async (req, res) => {
  const room = await Room.findOne({ number: String(req.body.room) });
  if (!room) return fail(res, "That room number does not exist");
  const data = { ...req.body };
  if (req.user.role === "housekeeping") Object.assign(data, { type: "maintenance", status: "pending" });
  if (!assigners.includes(req.user.role)) delete data.assignedTo;
  const problem = await wrongAssignee(data.type, data.assignedTo);
  if (problem) return fail(res, problem);
  await Task.create(data);
  if (data.type === "maintenance" && room.status !== "occupied") await room.set({ status: "maintenance" }).save();
  res.status(201).json({});
});
crud("guests", Guest, front);
crud("tasks", Task, all);
app.get("/api/feedback", allow(...front), async (req, res) => res.json(await Feedback.find().sort({ _id: -1 })));

app.get("/api/free", allow(...front), async (req, res) => res.json(await freeRooms(req.query.from, req.query.to)));
app.get("/api/bookings", allow(...front), async (req, res) =>
  res.json(await Booking.find().populate("guest room").sort({ _id: -1 })));

app.post("/api/bookings", allow(...front), async (req, res) => {
  const { guest, room, from, to } = req.body;
  await reserve(guest, room, from, to);
  res.status(201).json({});
});

app.post("/api/bookings/:id/:action", allow(...front), async (req, res) => {
  const b = await Booking.findById(req.params.id);
  if (!b) return fail(res, "Reservation not found", 404);
  const { action } = req.params;
  if (action === "check-in" && b.status === "reserved") {
    const room = await Room.findOneAndUpdate({ _id: b.room, status: "available" }, { status: "occupied" });
    if (!room) return fail(res, "Room is not available yet");
    b.status = "checked-in";
  } else if (action === "extra" && b.status === "checked-in") {
    b.extras.push({ name: req.body.name, amount: req.body.amount });
  } else if (action === "check-out" && b.status === "checked-in") {
    const nights = Math.max(1, Math.ceil((b.to - b.from) / 86400000));
    const roomTotal = nights * b.rate;
    const extrasTotal = b.extras.reduce((sum, e) => sum + e.amount, 0);
    const tax = Math.round((roomTotal + extrasTotal) * (await settings()).taxRate) / 100;
    b.bill = { nights, roomTotal, extrasTotal, tax, total: roomTotal + extrasTotal + tax };
    b.status = "checked-out";
    const room = await Room.findByIdAndUpdate(b.room, { status: "cleaning" });
    await Task.create({ room: room.number, type: "cleaning", details: "Clean after check-out" });
  } else if (action === "cancel" && b.status === "reserved") {
    b.status = "cancelled";
  } else return fail(res, "That action is not allowed now");
  await b.save();
  res.json({});
});

app.get("/api/report", allow("admin", "manager"), async (req, res) => {
  const [rooms, occupied, openTasks, done, ratings] = await Promise.all([
    Room.countDocuments(), Room.countDocuments({ status: "occupied" }),
    Task.countDocuments({ status: { $ne: "done" } }), Booking.find({ status: "checked-out" }), Feedback.find(),
  ]);
  res.json({
    "Total rooms": rooms,
    "Occupancy %": rooms ? Math.round((occupied / rooms) * 100) : 0,
    "Revenue": done.reduce((s, b) => s + b.bill.total, 0),
    "Open tasks": openTasks,
    "Average rating": ratings.length ? (ratings.reduce((s, f) => s + f.rating, 0) / ratings.length).toFixed(1) : "No ratings",
  });
});

app.use((err, req, res, next) => {
  if (err.code === 11000) {
    const field = Object.keys(err.keyPattern || {})[0];
    return fail(res, field === "number" ? "That room number already exists" : "An account with this email already exists");
  }
  if (err.name === "ValidationError")
    return fail(res, Object.values(err.errors).map((e) => e.name === "CastError" ? `Please enter a valid ${e.path}` : e.message).join(". "));
  if (err.name === "CastError") return fail(res, "Please check the values you entered");
  fail(res, err.message);
});

await mongoose.connect(MONGO_URI);
if (!(await User.exists({ role: "admin" })))
  await User.create({ name: "Admin", email: ADMIN_EMAIL, password: ADMIN_PASSWORD, role: "admin" });
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
