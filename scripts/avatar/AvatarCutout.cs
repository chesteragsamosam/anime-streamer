// Turns green-screen avatar pictures into the layered PNGs the overlay uses.
// Loaded by scripts/avatar/cutout.ps1 (Windows only: uses System.Drawing).
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class AvatarCutout
{
    // Every output is cut to this part of the 832 × 1248 source (head to chest),
    // so all layers stack exactly on top of each other.
    const int CropY = 70, CropH = 800;
    // Where to look for the mouth and the eyes in the source picture.
    static readonly Rectangle MouthArea = new Rectangle(330, 455, 180, 110);
    static readonly Rectangle EyesArea = new Rectangle(250, 335, 300, 130);
    const int Pad = 10, Feather = 7, DiffThreshold = 40;

    // Size every picture is brought to first (generators sometimes return 2× or other sizes).
    const int SrcW = 832, SrcH = 1248;

    static byte[] Load(string path, out int w, out int h)
    {
        using (var src = new Bitmap(path))
        {
            if (Math.Abs(src.Width * SrcH - src.Height * SrcW) > src.Width * 4)
                throw new Exception(Path.GetFileName(path) + " is " + src.Width + "x" + src.Height + "; it must be 2:3 portrait like 832x1248");
            w = SrcW; h = SrcH;
            using (var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb))
            {
                using (var g = Graphics.FromImage(bmp))
                {
                    g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                    g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
                    g.DrawImage(src, 0, 0, w, h);
                }
                var d = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                var buf = new byte[w * h * 4];
                Marshal.Copy(d.Scan0, buf, 0, buf.Length);
                bmp.UnlockBits(d);
                return buf; // BGRA
            }
        }
    }

    static void Save(string path, byte[] buf, int w, int h)
    {
        using (var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb))
        {
            var d = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
            Marshal.Copy(buf, 0, d.Scan0, buf.Length);
            bmp.UnlockBits(d);
            bmp.Save(path, ImageFormat.Png);
        }
    }

    /// Removes the green background, recovers the true edge colours, and strips green spill.
    static void Key(byte[] p)
    {
        for (int i = 0; i < p.Length; i += 4)
        {
            double b = p[i], g = p[i + 1], r = p[i + 2];
            double dom = g - Math.Max(r, b);
            double a = 1 - (dom - 12) / (200 - 12);
            if (a >= 1) a = 1;
            if (a < 0.08) { p[i] = p[i + 1] = p[i + 2] = p[i + 3] = 0; continue; }
            if (a < 1)
            {
                // pixel = a·colour + (1 − a)·pure green, so undo the mix.
                r /= a; b /= a; g = (g - (1 - a) * 255) / a;
            }
            g = Math.Min(g, (r + b) / 2); // no green spill: nothing on Trixie is greener than red/blue average
            p[i] = Clamp(b); p[i + 1] = Clamp(g); p[i + 2] = Clamp(r); p[i + 3] = Clamp(a * 255);
        }
    }

    // Average colour difference (0-255) outside the face above which a picture doesn't match its base.
    const double MisfitWarn = 6;
    // The face changes between pictures on purpose, so alignment only looks at hair, clothes and background.
    static readonly Rectangle Face = new Rectangle(250, 320, 310, 260);

    /// Mean difference between `a` and `b` moved by (dx, dy), sampled every `step` pixels outside the face.
    static double Misfit(byte[] a, byte[] b, int w, int h, int dx, int dy, int step)
    {
        long sum = 0, n = 0;
        for (int y = 40; y < h - 40; y += step)
            for (int x = 40; x < w - 40; x += step)
            {
                if (Face.Contains(x, y)) continue;
                int i = (y * w + x) * 4, j = ((y - dy) * w + (x - dx)) * 4;
                sum += Math.Abs(a[i] - b[j]) + Math.Abs(a[i + 1] - b[j + 1]) + Math.Abs(a[i + 2] - b[j + 2]);
                n += 3;
            }
        return (double)sum / n;
    }

    /// The small shift that lines `b` up with `a` best (image generators sometimes nudge the whole picture).
    static Point Align(byte[] a, byte[] b, int w, int h, out double err)
    {
        var best = Point.Empty;
        double bestErr = Misfit(a, b, w, h, 0, 0, 4);
        for (int dy = -24; dy <= 24; dy += 2)
            for (int dx = -24; dx <= 24; dx += 2)
            {
                double e = Misfit(a, b, w, h, dx, dy, 4);
                if (e < bestErr - 0.05) { bestErr = e; best = new Point(dx, dy); }
            }
        var coarse = best;
        for (int dy = coarse.Y - 1; dy <= coarse.Y + 1; dy++)
            for (int dx = coarse.X - 1; dx <= coarse.X + 1; dx++)
            {
                double e = Misfit(a, b, w, h, dx, dy, 4);
                if (e < bestErr - 0.05) { bestErr = e; best = new Point(dx, dy); }
            }
        err = Misfit(a, b, w, h, best.X, best.Y, 2);
        return best;
    }

    /// `p` moved by (dx, dy); uncovered pixels become green screen.
    static byte[] Shift(byte[] p, int w, int h, int dx, int dy)
    {
        var o = new byte[p.Length];
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
            {
                int i = (y * w + x) * 4, sx = x - dx, sy = y - dy;
                if (sx < 0 || sy < 0 || sx >= w || sy >= h) { o[i + 1] = 255; o[i + 3] = 255; continue; }
                int j = (sy * w + sx) * 4;
                o[i] = p[j]; o[i + 1] = p[j + 1]; o[i + 2] = p[j + 2]; o[i + 3] = p[j + 3];
            }
        return o;
    }

    static byte Clamp(double v) { return (byte)Math.Max(0, Math.Min(255, Math.Round(v))); }

    /// The box inside `area` where the two pictures really differ (ignores scattered JPEG noise).
    static Rectangle Changed(byte[] a, byte[] b, int w, Rectangle area)
    {
        int minX = int.MaxValue, minY = int.MaxValue, maxX = -1, maxY = -1;
        for (int by = area.Top; by < area.Bottom; by += 4)
            for (int bx = area.Left; bx < area.Right; bx += 4)
            {
                int n = 0;
                for (int y = by; y < by + 4; y++)
                    for (int x = bx; x < bx + 4; x++)
                    {
                        int i = (y * w + x) * 4;
                        int d = Math.Max(Math.Abs(a[i] - b[i]), Math.Max(Math.Abs(a[i + 1] - b[i + 1]), Math.Abs(a[i + 2] - b[i + 2])));
                        if (d > DiffThreshold) n++;
                    }
                if (n < 4) continue;
                minX = Math.Min(minX, bx); minY = Math.Min(minY, by);
                maxX = Math.Max(maxX, bx + 4); maxY = Math.Max(maxY, by + 4);
            }
        if (maxX < 0) return Rectangle.Empty;
        var r = Rectangle.FromLTRB(minX - Pad, minY - Pad, maxX + Pad, maxY + Pad);
        r.Intersect(area);
        return r;
    }

    /// The part of `full` inside `box`, faded out over the last few pixels so it blends into the base.
    static byte[] Patch(byte[] full, int w, int h, Rectangle box)
    {
        var o = new byte[full.Length];
        for (int y = box.Top; y < box.Bottom; y++)
            for (int x = box.Left; x < box.Right; x++)
            {
                int edge = Math.Min(Math.Min(x - box.Left, box.Right - 1 - x), Math.Min(y - box.Top, box.Bottom - 1 - y));
                double f = Math.Min(1.0, (edge + 1) / (double)Feather);
                int i = (y * w + x) * 4;
                o[i] = full[i]; o[i + 1] = full[i + 1]; o[i + 2] = full[i + 2];
                o[i + 3] = (byte)Math.Round(full[i + 3] * f);
            }
        return o;
    }

    static byte[] Crop(byte[] p, int w, out int h)
    {
        h = CropH;
        var o = new byte[w * CropH * 4];
        Buffer.BlockCopy(p, CropY * w * 4, o, 0, o.Length);
        return o;
    }

    static string Find(string dir, string name)
    {
        foreach (var ext in new[] { ".png", ".jpg", ".jpeg", ".webp" })
        {
            var f = Path.Combine(dir, name + ext);
            if (File.Exists(f)) return f;
        }
        return null;
    }

    /// Makes trixie_<emotion>_base.png, _mouth_{small,wide,round}.png and _eyes_closed.png.
    public static string Run(string srcDir, string outDir, string emotion)
    {
        var log = new System.Text.StringBuilder();
        var basePath = Find(srcDir, emotion + "_closed");
        if (basePath == null) return emotion + ": no " + emotion + "_closed picture, skipped";

        int w, h;
        var raw = Load(basePath, out w, out h);
        var keyed = (byte[])raw.Clone();
        Key(keyed);
        int ch;
        Save(Path.Combine(outDir, "trixie_" + emotion + "_base.png"), Crop(keyed, w, out ch), w, ch);
        log.AppendFormat("{0}: base from {1}\n", emotion, Path.GetFileName(basePath));

        var layers = new[] {
            new { From = "small", To = "mouth_small", Area = MouthArea },
            new { From = "wide", To = "mouth_wide", Area = MouthArea },
            new { From = "round", To = "mouth_round", Area = MouthArea },
            new { From = "blink", To = "eyes_closed", Area = EyesArea },
        };
        foreach (var l in layers)
        {
            var path = Find(srcDir, emotion + "_" + l.From);
            if (path == null) { log.AppendFormat("{0}: no {0}_{1} picture, layer skipped\n", emotion, l.From); continue; }
            int w2, h2;
            var other = Load(path, out w2, out h2);
            double err;
            var shift = Align(raw, other, w, h, out err);
            if (shift != Point.Empty) other = Shift(other, w, h, shift.X, shift.Y);
            string note = (shift != Point.Empty ? String.Format(", shifted {0},{1}px to line up", shift.X, shift.Y) : "")
                + (err > MisfitWarn ? String.Format(" -- WARNING: still doesn't line up well (difference {0:F1}); regenerate it from {1}_closed", err, emotion) : "");
            var box = Changed(raw, other, w, l.Area);
            if (box.IsEmpty) { log.AppendFormat("{0}: {1} looks the same as closed; skipped\n", emotion, l.From); continue; }
            Key(other);
            var patch = Patch(other, w, h, box);
            Save(Path.Combine(outDir, "trixie_" + emotion + "_" + l.To + ".png"), Crop(patch, w, out ch), w, ch);
            log.AppendFormat("{0}: {1} from {2}, area x{3}-{4} y{5}-{6}{7}\n", emotion, l.To, Path.GetFileName(path), box.Left, box.Right, box.Top, box.Bottom, note);
        }
        return log.ToString().TrimEnd();
    }
}
