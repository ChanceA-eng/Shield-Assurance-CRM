using System;
using System.Globalization;
using System.IO;

public static class QuoteScanFixture {
  public static int Main(string[] args) {
    foreach (string arg in args) {
      if (arg == "--version") {
        Console.WriteLine("ClamAV 1.5.4/1/" + DateTime.UtcNow.ToString("r", CultureInfo.InvariantCulture));
        return 0;
      }
    }
    string file = args[args.Length - 1];
    return File.ReadAllText(file).StartsWith("SYNTHETIC_BLOCK", StringComparison.Ordinal) ? 1 : 0;
  }
}
