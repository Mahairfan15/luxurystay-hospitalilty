import express from "express";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { User, Room, Guest, Booking, Task, Feedback } from "./models.js";

const { MONGO_URI, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, PORT = 5000, TAX_RATE = 0 } = process.env;
if (!JWT_SECRET) throw new Error("Add JWT_SECRET to backend/.env");

const app = express();
app.use(express.json());
const fail = (res, message, code = 400) => res.status(code).json({ message });

app.post("/api/login", async (req, res) => {
  const email = String(req.body.email || "").toLowerCase();
  const user = await User.findOne({ email, active: "yes" }).select("+password");
  if (!user || !(await bcrypt.compare(String(req.body.password || ""), user.password)))
    return fail(res, "Wrong email or password", 401);
  const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: "8h" });
  res.json({ token, name: user.name, role: user.role });
});

async function reserve(guest, room, from, to) {
  const start = new Date(from), end = new Date(to);
  if (!(end > start)) throw new Error("Check-out must be after check-in");
  const [g, r] = await Promise.all([Guest.findById(guest), Room.findById(room)]);
  if (!g || !r) throw new Error("Choose a guest and a room");
  if (await Booking.exists({ room, status: { $in: ["reserved", "checked-in"] }, from: { $lt: end }, to: { $gt: start } }))
    throw new Error("This room is already booked for those dates");
  await Booking.create({ guest, room, from: start, to: end, rate: r.price });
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
mine.get("/rooms", async (req, res) => res.json(await Room.find({ status: { $ne: "maintenance" } }, "number type price")));
mine.get("/bookings", async (req, res) =>
  res.json(await Booking.find({ guest: req.guest.id }).populate("room", "number type").sort({ _id: -1 })));
mine.post("/bookings", async (req, res) => {
  const { room, from, to } = req.body;
  if (!(from >= new Date().toISOString().slice(0, 10))) return fail(res, "Check-in cannot be in the past");
  await reserve(req.guest.id, room, from, to);
  res.status(201).json({});
});
mine.post("/bookings/:id/cancel", async (req, res) => {
  const done = await Booking.findOneAndUpdate({ _id: req.params.id, guest: req.guest.id, status: "reserved" }, { status: "cancelled" });
  return done ? res.json({}) : fail(res, "This booking cannot be cancelled");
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
    if (id) req.user = await User.findOne({ _id: id, active: "yes" });
  } catch {}
  return req.user ? next() : fail(res, "Please log in again", 401);
});

const allow = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : fail(res, "You do not have permission", 403);
const front = ["admin", "manager", "receptionist"];
const all = [...front, "housekeeping"];

function crud(path, Model, read, write = read) {
  app.get(`/api/${path}`, allow(...read), async (req, res) => res.json(await Model.find().sort({ _id: -1 })));
  app.post(`/api/${path}`, allow(...write), async (req, res) => {
    const data = { ...req.body };
    if (path === "guests") { delete data.password; delete data.accountEmail; }
    res.status(201).json({ id: (await Model.create(data)).id });
  });
  app.put(`/api/${path}/:id`, allow(...(path === "rooms" ? all : write)), async (req, res) => {
    const doc = await Model.findById(req.params.id);
    if (!doc) return fail(res, "Not found", 404);
    let data = { ...req.body };
    if (path === "rooms" && !write.includes(req.user.role)) data = { status: data.status };
    if (!data.password) delete data.password;
    if (path === "guests") { delete data.password; delete data.accountEmail; }
    if (path === "users" && doc.id === req.user.id && (data.role !== "admin" || data.active !== "yes"))
      return fail(res, "You cannot remove your own admin access");
    await doc.set(data).save();
    if (path === "tasks" && doc.type === "cleaning" && doc.status === "done")
      await Room.updateOne({ number: doc.room, status: "cleaning" }, { status: "available" });
    res.json({ id: doc.id });
  });
}
crud("users", User, ["admin"]);
crud("rooms", Room, all, ["admin", "manager"]);
crud("guests", Guest, front);
crud("tasks", Task, all);
crud("feedback", Feedback, front);

app.get("/api/bookings", allow(...front), async (req, res) =>
  res.json(await Booking.find().populate("guest room").sort({ _id: -1 })));

app.post("/api/bookings", allow(...front), async (req, res) => {
  const { guest, room, from, to } = req.body;
  await reserve(guest, room, from, to);
  res.status(201).json({});
});

app.post("/api/bookings/:id/:action", allow(...front), async (req, res) => {
  const b = await Booking.findById(req.params.id);
  if (!b) return fail(res, "Booking not found", 404);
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
    const tax = Math.round((roomTotal + extrasTotal) * TAX_RATE) / 100;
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

app.use((err, req, res, next) => fail(res, err.code === 11000 ? "That already exists" : err.message));

await mongoose.connect(MONGO_URI);
if (!(await User.exists({ role: "admin" })))
  await User.create({ name: "Admin", email: ADMIN_EMAIL, password: ADMIN_PASSWORD, role: "admin" });
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
